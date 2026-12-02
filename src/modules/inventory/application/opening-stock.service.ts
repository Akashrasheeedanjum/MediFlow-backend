import { Injectable } from '@nestjs/common';
import { DomainError, forbidden, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { maySeeCosts, ProductService } from '../../catalog/application/product.service';
import type { Product } from '../../catalog/domain/product';
import { LocationRepository } from '../../organization/domain/location';
import { CurrencyLockService } from '../../settings/application/currency-lock.service';
import { DocumentNumberService } from '../../settings/application/document-number.service';
import { BATCH_NUMBER, isCalendarDate, type Batch } from '../domain/batch';
import {
  OpeningStockRepository,
  type OpeningStock,
  type OpeningStockLine,
} from '../domain/opening-stock';
import { MAX_DOCUMENT_LINES } from '../domain/stock';
import { BatchService } from './batch.service';
import { InventoryLedger, locationInactive } from './inventory-ledger';

export interface OpeningLineInput {
  readonly productId: string;
  readonly packagingId: string;
  /** Whole number of the packaging level. */
  readonly quantity: number;
  readonly batchNumber?: string | null;
  readonly expiryDate?: string | null;
  readonly manufacturingDate?: string | null;
  /** Cost of one packaging level in minor units. Needs `catalog.costs.read`. */
  readonly cost?: number | null;
}

export interface OpeningInput {
  readonly locationId: string;
  readonly note: string;
  /** The currency of the entered costs; needed when any cost is given. */
  readonly currency: string | null;
  /** Repeating a request with the same id returns the first document instead of a second one. */
  readonly clientRequestId: string | null;
  readonly lines: readonly OpeningLineInput[];
}

interface Issue {
  readonly line: number;
  readonly code: string;
}

const MAX_AMOUNT = 1_000_000_000_000;
const DOCUMENT_TYPE = 'opening-stock';

@Injectable()
export class OpeningStockService {
  constructor(
    private readonly documents: OpeningStockRepository,
    private readonly locations: LocationRepository,
    private readonly products: ProductService,
    private readonly batches: BatchService,
    private readonly ledger: InventoryLedger,
    private readonly numbers: DocumentNumberService,
    private readonly currency: CurrencyLockService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    access: TenantAccess,
    query: PageQuery<'postedAt'>,
    filter: { locationId?: string },
  ): Promise<Page<OpeningStock>> {
    return this.documents.page(locationScopeFor(access, PERMISSION.inventoryRead), query, filter);
  }

  async get(access: TenantAccess, id: string): Promise<OpeningStock> {
    const scope = locationScopeFor(access, PERMISSION.inventoryRead);
    const document = await this.documents.findById(scope, id);
    if (!document) throw notFound('Opening stock');
    return document;
  }

  async post(actor: TenantActor, input: OpeningInput): Promise<OpeningStock> {
    if (input.lines.length < 1 || input.lines.length > MAX_DOCUMENT_LINES) {
      throw invalid([{ line: -1, code: 'LINE_COUNT' }]);
    }
    const hasCosts = input.lines.some((line) => line.cost !== undefined && line.cost !== null);
    if (input.lines.some((line) => line.cost !== undefined) && !maySeeCosts(actor.tenant)) {
      throw forbidden('COSTS_FORBIDDEN', 'Costs need the permission catalog.costs.read');
    }
    try {
      return await this.transactions.run(() => this.postIn(actor, input, hasCosts));
    } catch (error) {
      // Two identical requests at once: the second one finds the first one's document.
      if (input.clientRequestId && isDuplicate(error)) {
        const first = await this.documents.findByRequest(actor.tenant.scope, input.clientRequestId);
        if (first) return first;
      }
      throw error;
    }
  }

  private async postIn(actor: TenantActor, input: OpeningInput, hasCosts: boolean) {
    const scope = actor.tenant.scope;
    if (input.clientRequestId) {
      const first = await this.documents.findByRequest(scope, input.clientRequestId);
      if (first) return first;
    }
    // Only where the actor may adjust stock; elsewhere the location does not exist for them.
    const adjust = locationScopeFor(actor.tenant, PERMISSION.inventoryAdjust);
    const location = await this.locations.findById(adjust, input.locationId);
    if (!location) throw notFound('Location');
    if (location.status !== 'active') throw locationInactive();

    const products = new Map<string, Product | null>();
    for (const id of new Set(input.lines.map((line) => line.productId))) {
      // Another company's product does not exist here, like a missing one.
      products.set(id, await this.products.get(scope, id).catch(() => null));
    }
    const issues = checkLines(input.lines, products);
    if (issues.length > 0) throw invalid(issues);

    const currency = hasCosts ? (await this.currency.lockFor(actor, input.currency)).code : null;
    const lines: OpeningStockLine[] = [];
    for (const [index, line] of input.lines.entries()) {
      const product = products.get(line.productId)!;
      const level = product.packaging.find((p) => p.id === line.packagingId)!;
      const cost = line.cost == null ? null : { amount: line.cost, perQuantity: level.factor };
      let batch: Batch | null = null;
      if (product.tracksBatches) {
        batch = await this.batches.ensure(scope, index, {
          productId: product.id,
          batchNumber: line.batchNumber!,
          expiryDate: line.expiryDate!,
          manufacturingDate: line.manufacturingDate ?? null,
          cost,
        });
      }
      lines.push({
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        packagingId: level.id,
        unitId: level.unitId,
        factor: level.factor,
        quantity: line.quantity,
        baseQuantity: line.quantity * level.factor,
        batchId: batch?.id ?? null,
        batchNumber: batch?.batchNumber ?? null,
        expiryDate: batch?.expiryDate ?? null,
        cost,
      });
    }

    const number = await this.numbers.next(scope, 'stock-adjustment', location);
    const document = await this.documents.create(scope, {
      number,
      locationId: location.id,
      note: input.note.trim(),
      lines,
      currency,
      clientRequestId: input.clientRequestId,
      postedBy: actor.userId,
    });
    await this.ledger.apply(
      actor,
      'opening',
      { type: DOCUMENT_TYPE, id: document.id, number },
      lines.map((line) => ({
        locationId: location.id,
        productId: line.productId,
        batchId: line.batchId,
        expiryDate: line.expiryDate,
        delta: { available: line.baseQuantity },
        entered: {
          packagingId: line.packagingId,
          unitId: line.unitId,
          factor: line.factor,
          quantity: line.quantity,
        },
        cost: line.cost,
      })),
    );
    const entry = auditEntry(actor, 'stock.opening-posted', 'stock-adjustment', document.id, {
      number,
      locationId: location.id,
      lines: lines.length,
    });
    await this.audit.recordTenant(scope, entry);
    return document;
  }
}

const invalid = (issues: Issue[]) =>
  new DomainError('validation', 'OPENING_STOCK_INVALID', 'Some lines are invalid', issues);

const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/** Every reason a line cannot be posted, so that all can be shown at once. */
export function checkLines(
  lines: readonly OpeningLineInput[],
  products: ReadonlyMap<string, Product | null>,
): Issue[] {
  const issues: Issue[] = [];
  lines.forEach((line, index) => {
    const at = (code: string) => issues.push({ line: index, code });
    const product = products.get(line.productId);
    if (!product) return at('PRODUCT_NOT_FOUND');
    if (product.status !== 'active') at('PRODUCT_NOT_ACTIVE');
    const level = product.packaging.find((p) => p.id === line.packagingId);
    if (!level) at('PACKAGING_NOT_FOUND');
    else if (level.status !== 'active') at('PACKAGING_INACTIVE');
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) at('QUANTITY_INVALID');
    else if (level && !Number.isSafeInteger(line.quantity * level.factor)) at('QUANTITY_INVALID');
    if (
      line.cost != null &&
      (!Number.isSafeInteger(line.cost) || line.cost < 0 || line.cost > MAX_AMOUNT)
    ) {
      at('COST_INVALID');
    }
    if (product.tracksBatches) {
      if (!line.batchNumber || !BATCH_NUMBER.test(line.batchNumber.trim()))
        at('BATCH_NUMBER_REQUIRED');
      if (!line.expiryDate || !isCalendarDate(line.expiryDate)) at('EXPIRY_REQUIRED');
      const made = line.manufacturingDate;
      if (made && !isCalendarDate(made)) at('MANUFACTURING_DATE_INVALID');
      else if (made && line.expiryDate && made > line.expiryDate) at('MANUFACTURING_AFTER_EXPIRY');
    } else if (line.batchNumber || line.expiryDate || line.manufacturingDate) {
      at('BATCH_NOT_TRACKED');
    }
  });
  return issues;
}
