import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { conflict, DomainError, forbidden, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { covers, locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { ProductService } from '../../catalog/application/product.service';
import type { Product } from '../../catalog/domain/product';
import { LocationRepository } from '../../organization/domain/location';
import { DocumentNumberService } from '../../settings/application/document-number.service';
import { BatchRepository, type Batch } from '../domain/batch';
import { LocationGuardRepository, MAX_DOCUMENT_LINES, type LedgerLine } from '../domain/stock';
import {
  outstanding,
  TransferRepository,
  type StockTransfer,
  type TransferChange,
  type TransferFilter,
  type TransferLine,
  type TransferStatus,
} from '../domain/transfer';
import { InventoryLedger, locationInactive } from './inventory-ledger';

export interface TransferLineInput {
  readonly productId: string;
  readonly packagingId: string;
  /** Whole number of the packaging level. */
  readonly quantity: number;
  /** Required for products with batches: an existing batch of the product. */
  readonly batchId?: string | null;
}

export interface TransferInput {
  readonly sourceLocationId: string;
  readonly destinationLocationId: string;
  readonly note: string;
  readonly clientRequestId: string | null;
  readonly lines: readonly TransferLineInput[];
}

export interface ReceiptInput {
  /** Repeating a receipt with the same id changes nothing. */
  readonly clientRequestId: string | null;
  readonly note: string;
  /** Whole base units per transfer line. */
  readonly lines: readonly { readonly lineId: string; readonly quantity: number }[];
}

interface Issue {
  readonly line: number;
  readonly code: string;
}

const DOCUMENT_TYPE = 'stock-transfer';
/** Ids of lines and receipts, in the 24 hex digits the database uses. */
const newId = () => randomBytes(12).toString('hex');

const invalid = (code: string, issues: Issue[]) =>
  new DomainError('validation', code, 'Some lines are invalid', issues);
const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;
const versionConflict = () =>
  conflict('VERSION_CONFLICT', 'The transfer was changed meanwhile. Reload it and try again');

/**
 * Stock transfers (3f). A draft moves no stock; dispatch moves it from available at the source to
 * in transit at the destination; receipts move it to available at the destination; cancelling
 * after dispatch returns what is still in transit to the source. Every stock change goes through
 * the ledger in the transaction that changes the transfer.
 *
 * Rule R3: every operation writes the guards of both locations before it checks them, and the
 * deactivation of a location writes its guard before it counts open transfers there. So a
 * transfer operation and a conflicting deactivation never both commit.
 */
@Injectable()
export class StockTransferService {
  constructor(
    private readonly transfers: TransferRepository,
    private readonly locations: LocationRepository,
    private readonly guards: LocationGuardRepository,
    private readonly products: ProductService,
    private readonly batches: BatchRepository,
    private readonly ledger: InventoryLedger,
    private readonly numbers: DocumentNumberService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    access: TenantAccess,
    query: PageQuery<'createdAt'>,
    filter: TransferFilter,
  ): Promise<Page<StockTransfer>> {
    return this.transfers.page(locationScopeFor(access, PERMISSION.inventoryRead), query, filter);
  }

  /** Visible with `inventory.read` at the source or the destination. */
  async get(access: TenantAccess, id: string): Promise<StockTransfer> {
    const transfer = await this.transfers.findById(
      locationScopeFor(access, PERMISSION.inventoryRead),
      id,
    );
    if (!transfer) throw notFound('Stock transfer');
    return transfer;
  }

  async create(actor: TenantActor, input: TransferInput): Promise<StockTransfer> {
    if (input.lines.length < 1 || input.lines.length > MAX_DOCUMENT_LINES) {
      throw invalid('TRANSFER_INVALID', [{ line: -1, code: 'LINE_COUNT' }]);
    }
    if (input.sourceLocationId === input.destinationLocationId) {
      throw invalid('TRANSFER_INVALID', [{ line: -1, code: 'SAME_LOCATION' }]);
    }
    try {
      return await this.transactions.run(() => this.createIn(actor, input));
    } catch (error) {
      if (input.clientRequestId && isDuplicate(error)) {
        const first = await this.transfers.findByRequest(actor.tenant.scope, input.clientRequestId);
        if (first) return first;
      }
      throw error;
    }
  }

  private async createIn(actor: TenantActor, input: TransferInput): Promise<StockTransfer> {
    const scope = actor.tenant.scope;
    if (input.clientRequestId) {
      const first = await this.transfers.findByRequest(scope, input.clientRequestId);
      if (first) return first;
    }
    // The source only where the actor manages transfers; elsewhere it does not exist for them.
    const manage = locationScopeFor(actor.tenant, PERMISSION.transfersManage);
    const source = await this.locations.findById(manage, input.sourceLocationId);
    if (!source) throw notFound('Location');
    await this.protect(actor, [source.id, input.destinationLocationId]);
    const active = new Set(await this.locations.findActiveIds(scope));
    if (!active.has(source.id)) throw locationInactive();
    if (!active.has(input.destinationLocationId)) {
      // Any active location of the company can receive; an unknown one does not exist.
      if ((await this.locations.countExisting(scope, [input.destinationLocationId])) === 0) {
        throw notFound('Location');
      }
      throw locationInactive();
    }

    const products = new Map<string, Product | null>();
    for (const id of new Set(input.lines.map((line) => line.productId))) {
      products.set(id, await this.products.get(scope, id).catch(() => null));
    }
    const named = input.lines.map((l) => l.batchId).filter((id): id is string => Boolean(id));
    const batches = new Map(
      (await this.batches.findByIds(scope, [...new Set(named)])).map((b) => [b.id, b]),
    );
    const issues = checkTransferLines(input.lines, products, batches);
    if (issues.length > 0) throw invalid('TRANSFER_INVALID', issues);

    const lines: TransferLine[] = input.lines.map((line) => {
      const product = products.get(line.productId)!;
      const level = product.packaging.find((p) => p.id === line.packagingId)!;
      const base = product.packaging.find((p) => p.factor === 1)!;
      const batch = line.batchId ? batches.get(line.batchId)! : null;
      return {
        id: newId(),
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        packagingId: level.id,
        unitId: level.unitId,
        factor: level.factor,
        quantity: line.quantity,
        baseQuantity: line.quantity * level.factor,
        basePackagingId: base.id,
        baseUnitId: base.unitId,
        batchId: batch?.id ?? null,
        batchNumber: batch?.batchNumber ?? null,
        expiryDate: batch?.expiryDate ?? null,
        dispatched: 0,
        received: 0,
        returned: 0,
      };
    });
    // Rule R5: document lines lock the packaging levels they use, like movements do.
    const used = new Map<string, Set<string>>();
    for (const line of lines) {
      const levels = used.get(line.productId) ?? new Set<string>();
      levels.add(line.packagingId).add(line.basePackagingId);
      used.set(line.productId, levels);
    }
    for (const [productId, levels] of [...used].sort(([a], [b]) => a.localeCompare(b))) {
      await this.products.recordStockUse(actor, productId, [...levels]);
    }

    const number = await this.numbers.next(scope, 'stock-transfer', source);
    const transfer = await this.transfers.create(scope, {
      number,
      status: 'draft',
      sourceLocationId: source.id,
      destinationLocationId: input.destinationLocationId,
      note: input.note.trim(),
      lines,
      history: [{ status: 'draft', by: actor.userId, at: new Date() }],
      clientRequestId: input.clientRequestId,
      createdBy: actor.userId,
    });
    await this.record(actor, 'stock.transfer-created', transfer);
    return transfer;
  }

  /** Draft to dispatched. Repeating it on a dispatched transfer changes nothing. */
  dispatch(actor: TenantActor, id: string): Promise<StockTransfer> {
    return this.transactions.run(async () => {
      const transfer = await this.load(actor, id, PERMISSION.transfersManage, 'source');
      if (transfer.status !== 'draft') {
        if (transfer.status === 'cancelled') throw closed('TRANSFER_CANCELLED');
        return transfer;
      }
      await this.protect(actor, [transfer.sourceLocationId, transfer.destinationLocationId]);
      const lines = transfer.lines.map((line) => ({ ...line, dispatched: line.baseQuantity }));
      const updated = await this.change(actor, transfer, 'dispatched', {
        lines,
        dispatchedAt: new Date(),
      });
      // Both locations must be active: the ledger writes both guards and checks them (R3).
      await this.ledger.apply(
        actor,
        'transfer-dispatch',
        this.reference(transfer),
        transfer.lines.flatMap((line): LedgerLine[] => [
          {
            ...this.key(line, transfer.sourceLocationId),
            delta: { available: -line.baseQuantity },
            entered: this.entered(line, -line.quantity),
            cost: null,
          },
          {
            ...this.key(line, transfer.destinationLocationId),
            delta: { inTransit: line.baseQuantity },
            entered: this.entered(line, line.quantity),
            cost: null,
          },
        ]),
      );
      await this.record(actor, 'stock.transfer-dispatched', updated);
      return updated;
    });
  }

  /** Part or all of what is in transit arrives at the destination. */
  receive(actor: TenantActor, id: string, input: ReceiptInput): Promise<StockTransfer> {
    return this.transactions.run(async () => {
      const transfer = await this.load(actor, id, PERMISSION.transfersReceive, 'destination');
      if (
        input.clientRequestId &&
        transfer.receipts.some((r) => r.clientRequestId === input.clientRequestId)
      ) {
        return transfer;
      }
      if (transfer.status !== 'dispatched' && transfer.status !== 'partially_received') {
        throw closed('TRANSFER_NOT_IN_TRANSIT');
      }
      const issues = checkReceipt(transfer, input);
      if (issues.length > 0) throw invalid('RECEIPT_INVALID', issues);
      await this.protect(actor, [transfer.sourceLocationId, transfer.destinationLocationId]);

      const quantities = new Map(
        input.lines.filter((l) => l.quantity > 0).map((l) => [l.lineId, l.quantity]),
      );
      const lines = transfer.lines.map((line) => ({
        ...line,
        received: line.received + (quantities.get(line.id) ?? 0),
      }));
      const done = lines.every((line) => outstanding(line) === 0);
      const now = new Date();
      const updated = await this.change(actor, transfer, done ? 'received' : 'partially_received', {
        lines,
        receipts: [
          ...transfer.receipts,
          {
            id: newId(),
            clientRequestId: input.clientRequestId,
            lines: [...quantities].map(([lineId, quantity]) => ({ lineId, quantity })),
            note: input.note.trim(),
            receivedBy: actor.userId,
            receivedAt: now,
          },
        ],
        closedAt: done ? now : null,
      });
      await this.ledger.apply(
        actor,
        'transfer-receive',
        this.reference(transfer),
        transfer.lines
          .filter((line) => quantities.has(line.id))
          .map((line) => {
            const quantity = quantities.get(line.id)!;
            return {
              ...this.key(line, transfer.destinationLocationId),
              delta: { inTransit: -quantity, available: quantity },
              entered: this.baseEntered(line, quantity),
              cost: null,
            };
          }),
      );
      await this.record(actor, 'stock.transfer-received', updated, { complete: done });
      return updated;
    });
  }

  /**
   * A draft is cancelled without stock. After dispatch, whatever is still in transit returns to
   * the source through the ledger; received quantities stay received. Repeating it changes
   * nothing.
   */
  cancel(actor: TenantActor, id: string, reason: string): Promise<StockTransfer> {
    return this.transactions.run(async () => {
      const transfer = await this.load(actor, id, PERMISSION.transfersManage, 'source');
      if (transfer.status === 'cancelled') return transfer;
      if (transfer.status === 'received') throw closed('TRANSFER_CLOSED');
      await this.protect(actor, [transfer.sourceLocationId, transfer.destinationLocationId]);
      const returning = transfer.lines.filter((line) => outstanding(line) > 0);
      const lines = transfer.lines.map((line) => ({
        ...line,
        returned: line.returned + outstanding(line),
      }));
      const updated = await this.change(actor, transfer, 'cancelled', {
        lines,
        cancelReason: reason.trim() || null,
        closedAt: new Date(),
      });
      if (returning.length > 0) {
        await this.ledger.apply(
          actor,
          'transfer-return',
          this.reference(transfer),
          returning.flatMap((line): LedgerLine[] => {
            const quantity = outstanding(line);
            return [
              {
                ...this.key(line, transfer.destinationLocationId),
                delta: { inTransit: -quantity },
                entered: this.baseEntered(line, -quantity),
                cost: null,
              },
              {
                ...this.key(line, transfer.sourceLocationId),
                delta: { available: quantity },
                entered: this.baseEntered(line, quantity),
                cost: null,
              },
            ];
          }),
        );
      }
      await this.record(actor, 'stock.transfer-cancelled', updated, {
        returnedLines: returning.length,
      });
      return updated;
    });
  }

  /**
   * The transfer, if the actor holds the permission at the given end. Without read access it does
   * not exist; with read access only, the action is forbidden.
   */
  private async load(
    actor: TenantActor,
    id: string,
    permission: string,
    end: 'source' | 'destination',
  ): Promise<StockTransfer> {
    const transfer = await this.transfers.findById(
      locationScopeFor(actor.tenant, PERMISSION.inventoryRead),
      id,
    );
    if (!transfer) throw notFound('Stock transfer');
    const at = end === 'source' ? transfer.sourceLocationId : transfer.destinationLocationId;
    if (!covers(locationScopeFor(actor.tenant, permission), [at])) {
      throw forbidden(
        'TRANSFER_FORBIDDEN',
        `This needs the permission ${permission} at the ${end}`,
      );
    }
    return transfer;
  }

  /** Rule R3: writes the guards of both locations, in a fixed order, before anything is read. */
  private async protect(actor: TenantActor, locationIds: readonly string[]) {
    for (const id of [...new Set(locationIds)].sort()) {
      await this.guards.touch(actor.tenant.scope, id);
    }
  }

  private async change(
    actor: TenantActor,
    transfer: StockTransfer,
    status: TransferStatus,
    change: Partial<TransferChange>,
  ): Promise<StockTransfer> {
    const updated = await this.transfers.update(actor.tenant.scope, transfer.id, transfer.version, {
      status,
      lines: transfer.lines,
      receipts: transfer.receipts,
      history: [...transfer.history, { status, by: actor.userId, at: new Date() }],
      cancelReason: transfer.cancelReason,
      dispatchedAt: transfer.dispatchedAt,
      closedAt: transfer.closedAt,
      ...change,
    });
    if (!updated) throw versionConflict();
    return updated;
  }

  private reference(transfer: StockTransfer) {
    return { type: DOCUMENT_TYPE, id: transfer.id, number: transfer.number };
  }

  private key(line: TransferLine, locationId: string) {
    return {
      locationId,
      productId: line.productId,
      batchId: line.batchId,
      expiryDate: line.expiryDate,
    };
  }

  private entered(line: TransferLine, quantity: number) {
    return { packagingId: line.packagingId, unitId: line.unitId, factor: line.factor, quantity };
  }

  private baseEntered(line: TransferLine, quantity: number) {
    return { packagingId: line.basePackagingId, unitId: line.baseUnitId, factor: 1, quantity };
  }

  private async record(
    actor: TenantActor,
    action: string,
    transfer: StockTransfer,
    extra: Record<string, unknown> = {},
  ) {
    const entry = auditEntry(actor, action, 'stock-transfer', transfer.id, {
      number: transfer.number,
      sourceLocationId: transfer.sourceLocationId,
      destinationLocationId: transfer.destinationLocationId,
      ...extra,
    });
    await this.audit.recordTenant(actor.tenant.scope, entry);
  }
}

const closed = (code: string) =>
  conflict(code, 'This action is not possible in the transfer’s current status');

/** Every reason a line cannot be transferred, so that all can be shown at once. */
export function checkTransferLines(
  lines: readonly TransferLineInput[],
  products: ReadonlyMap<string, Product | null>,
  batches: ReadonlyMap<string, Batch>,
): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  lines.forEach((line, index) => {
    const at = (code: string) => issues.push({ line: index, code });
    const product = products.get(line.productId);
    if (!product) return at('PRODUCT_NOT_FOUND');
    if (product.status !== 'active') at('PRODUCT_NOT_ACTIVE');
    const level = product.packaging.find((p) => p.id === line.packagingId);
    if (!level) at('PACKAGING_NOT_FOUND');
    else if (level.status !== 'active') at('PACKAGING_INACTIVE');
    if (!product.packaging.some((p) => p.factor === 1)) at('PACKAGING_NOT_FOUND');
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) at('QUANTITY_INVALID');
    else if (level && !Number.isSafeInteger(line.quantity * level.factor)) at('QUANTITY_INVALID');
    if (product.tracksBatches) {
      if (!line.batchId) at('BATCH_REQUIRED');
      else if (batches.get(line.batchId)?.productId !== product.id) at('BATCH_NOT_FOUND');
    } else if (line.batchId) {
      at('BATCH_NOT_TRACKED');
    }
    const key = `${line.productId}:${line.batchId ?? ''}`;
    if (seen.has(key)) at('DUPLICATE_LINE');
    seen.add(key);
  });
  return issues;
}

/** A receipt never takes more than is in transit on a line. */
export function checkReceipt(transfer: StockTransfer, input: ReceiptInput): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  if (!input.lines.some((l) => l.quantity > 0)) issues.push({ line: -1, code: 'NOTHING_RECEIVED' });
  input.lines.forEach((entry, index) => {
    const at = (code: string) => issues.push({ line: index, code });
    const line = transfer.lines.find((l) => l.id === entry.lineId);
    if (!line) return at('LINE_NOT_FOUND');
    if (seen.has(entry.lineId)) at('DUPLICATE_LINE');
    seen.add(entry.lineId);
    if (!Number.isSafeInteger(entry.quantity) || entry.quantity < 0) at('QUANTITY_INVALID');
    else if (entry.quantity > outstanding(line)) at('OVER_RECEIPT');
  });
  return issues;
}
