import { Injectable } from '@nestjs/common';
import { DomainError, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { ProductService } from '../../catalog/application/product.service';
import type { Product } from '../../catalog/domain/product';
import { LocationRepository } from '../../organization/domain/location';
import { DocumentNumberService } from '../../settings/application/document-number.service';
import {
  AdjustmentRepository,
  allows,
  isReason,
  type AdjustmentDirection,
  type AdjustmentFilter,
  type AdjustmentLine,
  type StockAdjustment,
} from '../domain/adjustment';
import { BATCH_NUMBER, BatchRepository, isCalendarDate, type Batch } from '../domain/batch';
import { MAX_DOCUMENT_LINES } from '../domain/stock';
import { BatchService } from './batch.service';
import { InventoryLedger, locationInactive } from './inventory-ledger';

export interface AdjustmentLineInput {
  readonly direction: AdjustmentDirection;
  readonly productId: string;
  readonly packagingId: string;
  /** Whole number of the packaging level. */
  readonly quantity: number;
  /** An existing batch of the product. Required to decrease stock of a product with batches. */
  readonly batchId?: string | null;
  /** Or, to increase only: a batch number with its expiry, found or created (rule R1). */
  readonly batchNumber?: string | null;
  readonly expiryDate?: string | null;
}

export interface AdjustmentInput {
  readonly locationId: string;
  readonly reason: string;
  readonly note: string;
  /** Repeating a request with the same id returns the first document instead of a second one. */
  readonly clientRequestId: string | null;
  readonly lines: readonly AdjustmentLineInput[];
}

interface Issue {
  readonly line: number;
  readonly code: string;
}

const DOCUMENT_TYPE = 'stock-adjustment';

const invalid = (issues: Issue[]) =>
  new DomainError('validation', 'ADJUSTMENT_INVALID', 'Some lines are invalid', issues);

const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/**
 * Stock adjustments (3e): posted at once through the ledger, never edited or deleted. A wrong
 * adjustment is corrected by a new one in the other direction.
 */
@Injectable()
export class StockAdjustmentService {
  constructor(
    private readonly documents: AdjustmentRepository,
    private readonly locations: LocationRepository,
    private readonly products: ProductService,
    private readonly batches: BatchService,
    private readonly batchRecords: BatchRepository,
    private readonly ledger: InventoryLedger,
    private readonly numbers: DocumentNumberService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    access: TenantAccess,
    query: PageQuery<'postedAt'>,
    filter: AdjustmentFilter,
  ): Promise<Page<StockAdjustment>> {
    return this.documents.page(locationScopeFor(access, PERMISSION.inventoryRead), query, filter);
  }

  async get(access: TenantAccess, id: string): Promise<StockAdjustment> {
    const scope = locationScopeFor(access, PERMISSION.inventoryRead);
    const document = await this.documents.findById(scope, id);
    if (!document) throw notFound('Stock adjustment');
    return document;
  }

  async post(actor: TenantActor, input: AdjustmentInput): Promise<StockAdjustment> {
    const issues: Issue[] = [];
    if (input.lines.length < 1 || input.lines.length > MAX_DOCUMENT_LINES) {
      issues.push({ line: -1, code: 'LINE_COUNT' });
    }
    if (!isReason(input.reason)) issues.push({ line: -1, code: 'REASON_INVALID' });
    else if (input.reason === 'other' && !input.note.trim()) {
      issues.push({ line: -1, code: 'NOTE_REQUIRED' });
    }
    if (issues.length > 0) throw invalid(issues);
    try {
      return await this.transactions.run(() => this.postIn(actor, input));
    } catch (error) {
      // Two identical requests at once: the second one finds the first one's document.
      if (input.clientRequestId && isDuplicate(error)) {
        const first = await this.documents.findByRequest(actor.tenant.scope, input.clientRequestId);
        if (first) return first;
      }
      throw error;
    }
  }

  private async postIn(actor: TenantActor, input: AdjustmentInput): Promise<StockAdjustment> {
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
    const reason = input.reason as StockAdjustment['reason'];

    const products = new Map<string, Product | null>();
    for (const id of new Set(input.lines.map((line) => line.productId))) {
      products.set(id, await this.products.get(scope, id).catch(() => null));
    }
    const named = input.lines.map((l) => l.batchId).filter((id): id is string => Boolean(id));
    const known = new Map(
      (await this.batchRecords.findByIds(scope, [...new Set(named)])).map((b) => [b.id, b]),
    );
    const issues = checkAdjustmentLines(input.lines, products, known, reason);
    if (issues.length > 0) throw invalid(issues);

    const lines: AdjustmentLine[] = [];
    for (const [index, line] of input.lines.entries()) {
      const product = products.get(line.productId)!;
      const level = product.packaging.find((p) => p.id === line.packagingId)!;
      let batch: Batch | null = null;
      if (product.tracksBatches) {
        batch = line.batchId
          ? known.get(line.batchId)!
          : await this.batches.ensure(scope, index, {
              productId: product.id,
              batchNumber: line.batchNumber!,
              expiryDate: line.expiryDate!,
              manufacturingDate: null,
              cost: null,
            });
      }
      lines.push({
        direction: line.direction,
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
        cost: batch?.cost ?? null,
      });
    }

    const number = await this.numbers.next(scope, 'stock-adjustment', location);
    const document = await this.documents.create(scope, {
      number,
      locationId: location.id,
      reason,
      note: input.note.trim(),
      lines,
      clientRequestId: input.clientRequestId,
      postedBy: actor.userId,
    });
    // A decrease applies only where enough stock is there (INSUFFICIENT_STOCK otherwise), and
    // the whole document is rolled back with it.
    await this.ledger.apply(
      actor,
      'adjustment',
      { type: DOCUMENT_TYPE, id: document.id, number },
      lines.map((line) => {
        const sign = line.direction === 'increase' ? 1 : -1;
        return {
          locationId: location.id,
          productId: line.productId,
          batchId: line.batchId,
          expiryDate: line.expiryDate,
          delta: { available: sign * line.baseQuantity },
          entered: {
            packagingId: line.packagingId,
            unitId: line.unitId,
            factor: line.factor,
            quantity: sign * line.quantity,
          },
          cost: line.cost,
        };
      }),
    );
    const entry = auditEntry(actor, 'stock.adjustment-posted', 'stock-adjustment', document.id, {
      number,
      locationId: location.id,
      reason,
      lines: lines.length,
    });
    await this.audit.recordTenant(scope, entry);
    return document;
  }
}

/** Every reason a line cannot be posted, so that all can be shown at once. */
export function checkAdjustmentLines(
  lines: readonly AdjustmentLineInput[],
  products: ReadonlyMap<string, Product | null>,
  batches: ReadonlyMap<string, Batch>,
  reason: StockAdjustment['reason'],
): Issue[] {
  const issues: Issue[] = [];
  lines.forEach((line, index) => {
    const at = (code: string) => issues.push({ line: index, code });
    if (line.direction !== 'increase' && line.direction !== 'decrease') at('DIRECTION_INVALID');
    else if (!allows(reason, line.direction)) at('DIRECTION_NOT_ALLOWED');
    const product = products.get(line.productId);
    if (!product) return at('PRODUCT_NOT_FOUND');
    if (product.status !== 'active') at('PRODUCT_NOT_ACTIVE');
    const level = product.packaging.find((p) => p.id === line.packagingId);
    if (!level) at('PACKAGING_NOT_FOUND');
    else if (level.status !== 'active') at('PACKAGING_INACTIVE');
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) at('QUANTITY_INVALID');
    else if (level && !Number.isSafeInteger(line.quantity * level.factor)) at('QUANTITY_INVALID');
    if (!product.tracksBatches) {
      if (line.batchId || line.batchNumber || line.expiryDate) at('BATCH_NOT_TRACKED');
      return;
    }
    if (line.batchId) {
      // Another product's or another company's batch does not exist here.
      if (batches.get(line.batchId)?.productId !== product.id) at('BATCH_NOT_FOUND');
      return;
    }
    if (line.direction === 'decrease') return at('BATCH_REQUIRED');
    if (!line.batchNumber || !BATCH_NUMBER.test(line.batchNumber.trim())) {
      at('BATCH_NUMBER_REQUIRED');
    }
    if (!line.expiryDate || !isCalendarDate(line.expiryDate)) at('EXPIRY_REQUIRED');
  });
  return issues;
}
