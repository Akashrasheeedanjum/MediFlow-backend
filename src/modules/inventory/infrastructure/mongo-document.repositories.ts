import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import type { PageQuery } from '../../../core/contracts/pagination';
import { assertLocationScope, type LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { oid, retryOnDuplicate } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import type {
  AdjustmentFilter,
  AdjustmentReason,
  AdjustmentRepository,
  StockAdjustment,
} from '../domain/adjustment';
import type { ReorderLevel, ReorderLevelRepository } from '../domain/reorder-level';
import {
  OPEN_TRANSFER_STATUSES,
  type StockTransfer,
  type TransferChange,
  type TransferFilter,
  type TransferRepository,
} from '../domain/transfer';
import {
  OPENING_STOCK_MODEL,
  REORDER_LEVEL_MODEL,
  TRANSFER_MODEL,
  type OpeningStockRecord,
  type ReorderLevelRecord,
  type TransferRecord,
} from './inventory.schemas';
import { atLocations } from './mongo-stock.repositories';

const hex = (id: { toHexString(): string } | null | undefined) => id?.toHexString() ?? null;
const between = (field: string, from?: Date, to?: Date) =>
  from || to ? { [field]: { ...(from && { $gte: from }), ...(to && { $lt: to }) } } : {};

const toAdjustment = (row: Stored<OpeningStockRecord>): StockAdjustment => ({
  id: row._id.toHexString(),
  number: row.number,
  locationId: row.locationId.toHexString(),
  reason: row.reason as AdjustmentReason,
  note: row.note,
  lines: row.lines.map((line) => ({
    direction: line.direction ?? 'increase',
    productId: line.productId.toHexString(),
    sku: line.sku,
    productName: line.productName,
    packagingId: line.packagingId.toHexString(),
    unitId: line.unitId.toHexString(),
    factor: line.factor,
    quantity: line.quantity,
    baseQuantity: line.baseQuantity,
    batchId: hex(line.batchId),
    batchNumber: line.batchNumber ?? null,
    expiryDate: line.expiryDate ?? null,
    cost: line.cost ? { amount: line.cost.amount, perQuantity: line.cost.perQuantity } : null,
  })),
  clientRequestId: row.clientRequestId ?? null,
  postedBy: row.postedBy.toHexString(),
  postedAt: row.postedAt,
});

/** Adjustments share the collection of opening stock, as kind `adjustment`. */
@Injectable()
export class MongoAdjustmentRepository
  extends TenantScopedRepository<OpeningStockRecord>
  implements AdjustmentRepository
{
  constructor(@InjectModel(OPENING_STOCK_MODEL) model: Model<OpeningStockRecord>) {
    super(model);
  }

  async page(scope: LocationScope, query: PageQuery<'postedAt'>, filter: AdjustmentFilter) {
    const where = {
      kind: 'adjustment',
      ...atLocations(scope, filter.locationId),
      ...(filter.reason && { reason: filter.reason }),
      ...(filter.productId && { 'lines.productId': oid(filter.productId) }),
      ...between('postedAt', filter.from, filter.to),
    };
    const page = await this.pageIn(scope.tenant, where, query);
    return { ...page, items: page.items.map(toAdjustment) };
  }

  async findById(scope: LocationScope, id: string) {
    const where = { _id: oid(id), kind: 'adjustment', ...atLocations(scope) };
    const row = await this.findOneIn(scope.tenant, where);
    return row ? toAdjustment(row) : null;
  }

  async findByRequest(scope: TenantScope, clientRequestId: string) {
    const row = await this.findOneIn(scope, { kind: 'adjustment', clientRequestId });
    return row ? toAdjustment(row) : null;
  }

  async create(scope: TenantScope, input: Omit<StockAdjustment, 'id' | 'postedAt'>) {
    const values = {
      kind: 'adjustment',
      status: 'posted',
      number: input.number,
      locationId: oid(input.locationId),
      reason: input.reason,
      note: input.note,
      lines: input.lines.map((line) => ({
        ...line,
        productId: oid(line.productId),
        packagingId: oid(line.packagingId),
        unitId: oid(line.unitId),
        batchId: line.batchId ? oid(line.batchId) : null,
      })),
      currency: null,
      clientRequestId: input.clientRequestId,
      postedBy: oid(input.postedBy),
      postedAt: new Date(),
    };
    try {
      return toAdjustment(await this.insertIn(scope, values));
    } catch (error) {
      // The same request posted twice at once: run again, and return the first one then.
      return retryOnDuplicate(error);
    }
  }
}

const toTransfer = (row: Stored<TransferRecord>): StockTransfer => ({
  id: row._id.toHexString(),
  number: row.number,
  status: row.status,
  sourceLocationId: row.sourceLocationId.toHexString(),
  destinationLocationId: row.destinationLocationId.toHexString(),
  note: row.note,
  lines: row.lines.map((line) => ({
    id: line._id.toHexString(),
    productId: line.productId.toHexString(),
    sku: line.sku,
    productName: line.productName,
    packagingId: line.packagingId.toHexString(),
    unitId: line.unitId.toHexString(),
    factor: line.factor,
    quantity: line.quantity,
    baseQuantity: line.baseQuantity,
    basePackagingId: line.basePackagingId.toHexString(),
    baseUnitId: line.baseUnitId.toHexString(),
    batchId: hex(line.batchId),
    batchNumber: line.batchNumber ?? null,
    expiryDate: line.expiryDate ?? null,
    dispatched: line.dispatched,
    received: line.received,
    returned: line.returned,
  })),
  receipts: (row.receipts ?? []).map((receipt) => ({
    id: receipt._id.toHexString(),
    clientRequestId: receipt.clientRequestId ?? null,
    lines: receipt.lines.map((l) => ({ lineId: l.lineId.toHexString(), quantity: l.quantity })),
    note: receipt.note,
    receivedBy: receipt.receivedBy.toHexString(),
    receivedAt: receipt.receivedAt,
  })),
  history: (row.history ?? []).map((event) => ({
    status: event.status,
    by: event.by.toHexString(),
    at: event.at,
  })),
  cancelReason: row.cancelReason ?? null,
  clientRequestId: row.clientRequestId ?? null,
  version: row.version,
  createdBy: row.createdBy.toHexString(),
  createdAt: row.createdAt,
  dispatchedAt: row.dispatchedAt ?? null,
  closedAt: row.closedAt ?? null,
});

const changeRecord = (change: TransferChange) => ({
  status: change.status,
  lines: change.lines.map((line) => ({
    _id: oid(line.id),
    productId: oid(line.productId),
    sku: line.sku,
    productName: line.productName,
    packagingId: oid(line.packagingId),
    unitId: oid(line.unitId),
    factor: line.factor,
    quantity: line.quantity,
    baseQuantity: line.baseQuantity,
    basePackagingId: oid(line.basePackagingId),
    baseUnitId: oid(line.baseUnitId),
    batchId: line.batchId ? oid(line.batchId) : null,
    batchNumber: line.batchNumber,
    expiryDate: line.expiryDate,
    dispatched: line.dispatched,
    received: line.received,
    returned: line.returned,
  })),
  receipts: change.receipts.map((receipt) => ({
    _id: oid(receipt.id),
    clientRequestId: receipt.clientRequestId,
    lines: receipt.lines.map((l) => ({ lineId: oid(l.lineId), quantity: l.quantity })),
    note: receipt.note,
    receivedBy: oid(receipt.receivedBy),
    receivedAt: receipt.receivedAt,
  })),
  history: change.history.map((event) => ({
    status: event.status,
    by: oid(event.by),
    at: event.at,
  })),
  cancelReason: change.cancelReason,
  dispatchedAt: change.dispatchedAt,
  closedAt: change.closedAt,
});

/** Transfers where the source or the destination is permitted. */
function atEitherEnd(scope: LocationScope, filter: TransferFilter = {}) {
  assertLocationScope(scope);
  const permitted = scope.locationIds;
  const ends = (ids: 'all' | readonly string[]) => {
    const where = (field: string) =>
      ids === 'all' ? { [field]: { $exists: true } } : { [field]: { $in: ids.map(oid) } };
    if (filter.direction === 'outgoing') return [where('sourceLocationId')];
    if (filter.direction === 'incoming') return [where('destinationLocationId')];
    return [where('sourceLocationId'), where('destinationLocationId')];
  };
  if (filter.locationId) {
    const allowed = permitted === 'all' || permitted.includes(filter.locationId);
    return { $or: ends(allowed ? [filter.locationId] : []) };
  }
  return { $or: ends(permitted) };
}

@Injectable()
export class MongoTransferRepository
  extends TenantScopedRepository<TransferRecord>
  implements TransferRepository
{
  constructor(@InjectModel(TRANSFER_MODEL) model: Model<TransferRecord>) {
    super(model);
  }

  async page(scope: LocationScope, query: PageQuery<'createdAt'>, filter: TransferFilter) {
    const where = {
      ...atEitherEnd(scope, filter),
      ...(filter.status && { status: filter.status }),
      ...(filter.productId && { 'lines.productId': oid(filter.productId) }),
      ...between('createdAt', filter.from, filter.to),
    };
    const page = await this.pageIn(scope.tenant, where, query);
    return { ...page, items: page.items.map(toTransfer) };
  }

  async findById(scope: LocationScope, id: string) {
    const row = await this.findOneIn(scope.tenant, { _id: oid(id), ...atEitherEnd(scope) });
    return row ? toTransfer(row) : null;
  }

  async findByIdIn(scope: TenantScope, id: string) {
    const row = await this.findOneIn(scope, { _id: oid(id) });
    return row ? toTransfer(row) : null;
  }

  async findByRequest(scope: TenantScope, clientRequestId: string) {
    const row = await this.findOneIn(scope, { clientRequestId });
    return row ? toTransfer(row) : null;
  }

  async create(
    scope: TenantScope,
    input: Parameters<TransferRepository['create']>[1],
  ): Promise<StockTransfer> {
    const values = {
      number: input.number,
      sourceLocationId: oid(input.sourceLocationId),
      destinationLocationId: oid(input.destinationLocationId),
      note: input.note,
      clientRequestId: input.clientRequestId,
      version: 1,
      createdBy: oid(input.createdBy),
      ...changeRecord({
        status: input.status,
        lines: input.lines.map((line) => ({
          ...line,
          id: line.id || new Types.ObjectId().toHexString(),
        })),
        receipts: [],
        history: input.history,
        cancelReason: null,
        dispatchedAt: null,
        closedAt: null,
      }),
    };
    try {
      return toTransfer(await this.insertIn(scope, values));
    } catch (error) {
      return retryOnDuplicate(error);
    }
  }

  async update(scope: TenantScope, id: string, expectedVersion: number, change: TransferChange) {
    const row = await this.updateOneIn(
      scope,
      { _id: oid(id), version: expectedVersion },
      { ...changeRecord(change), version: expectedVersion + 1 },
    );
    return row ? toTransfer(row) : null;
  }

  countOpenAt(scope: TenantScope, locationId: string) {
    const at = oid(locationId);
    return this.countIn(scope, {
      status: { $in: OPEN_TRANSFER_STATUSES },
      $or: [{ sourceLocationId: at }, { destinationLocationId: at }],
    });
  }
}

const toReorderLevel = (row: Stored<ReorderLevelRecord>): ReorderLevel => ({
  locationId: row.locationId.toHexString(),
  productId: row.productId.toHexString(),
  reorderLevel: row.reorderLevel,
  updatedAt: row.updatedAt,
});

@Injectable()
export class MongoReorderLevelRepository
  extends TenantScopedRepository<ReorderLevelRecord>
  implements ReorderLevelRepository
{
  constructor(@InjectModel(REORDER_LEVEL_MODEL) model: Model<ReorderLevelRecord>) {
    super(model);
  }

  async list(
    scope: LocationScope,
    filter: { locationId?: string; productIds?: readonly string[] },
  ) {
    const where = {
      ...atLocations(scope, filter.locationId),
      reorderLevel: { $gt: 0 },
      ...(filter.productIds && { productId: { $in: filter.productIds.map(oid) } }),
    };
    return (await this.findIn(scope.tenant, where)).map(toReorderLevel);
  }

  async set(scope: TenantScope, locationId: string, productId: string, reorderLevel: number) {
    const where = { locationId: oid(locationId), productId: oid(productId) };
    try {
      const row = await this.updateOneIn(scope, where, { reorderLevel }, true);
      return toReorderLevel(row!);
    } catch (error) {
      return retryOnDuplicate(error);
    }
  }
}
