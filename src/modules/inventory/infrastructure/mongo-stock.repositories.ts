import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import type { PageQuery } from '../../../core/contracts/pagination';
import { assertLocationScope, type LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { oid, retryOnDuplicate } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import {
  batchKeyOf,
  type Batch,
  type BatchCost,
  type BatchInput,
  type BatchRepository,
} from '../domain/batch';
import type {
  OpeningStock,
  OpeningStockLine,
  OpeningStockRepository,
} from '../domain/opening-stock';
import {
  BUCKETS,
  type Balance,
  type BalanceFilter,
  type BalanceGrouping,
  type BalanceSort,
  type BalanceTotals,
  type MovementFilter,
  type BalanceKey,
  type BalanceRepository,
  type Buckets,
  type DocumentReference,
  type LocationGuardRepository,
  type Movement,
  type MovementRepository,
} from '../domain/stock';
import {
  BALANCE_MODEL,
  BATCH_MODEL,
  GUARD_MODEL,
  MOVEMENT_MODEL,
  OPENING_STOCK_MODEL,
  type BalanceRecord,
  type BatchRecord,
  type GuardRecord,
  type MovementRecord,
  type OpeningStockRecord,
} from './inventory.schemas';

const hex = (id: { toHexString(): string } | null) => id?.toHexString() ?? null;
const costOf = (cost: BatchCost | null | undefined): BatchCost | null =>
  cost ? { amount: cost.amount, perQuantity: cost.perQuantity } : null;
const bucketsFrom = (row: Partial<Buckets>): Buckets => ({
  available: row.available ?? 0,
  reserved: row.reserved ?? 0,
  damaged: row.damaged ?? 0,
  inTransit: row.inTransit ?? 0,
});
const keyFilter = ({ locationId, productId, batchId }: BalanceKey) => ({
  locationId: oid(locationId),
  productId: oid(productId),
  batchId: batchId ? oid(batchId) : null,
});

const toBatch = (row: Stored<BatchRecord>): Batch => ({
  id: row._id.toHexString(),
  productId: row.productId.toHexString(),
  batchNumber: row.batchNumber,
  batchKey: row.batchKey,
  expiryDate: row.expiryDate,
  manufacturingDate: row.manufacturingDate ?? null,
  cost: costOf(row.cost),
  createdAt: row.createdAt,
});

@Injectable()
export class MongoBatchRepository
  extends TenantScopedRepository<BatchRecord>
  implements BatchRepository
{
  constructor(@InjectModel(BATCH_MODEL) model: Model<BatchRecord>) {
    super(model);
  }

  async list(scope: TenantScope, filter: { productId?: string; q?: string }, limit: number) {
    const where = {
      ...(filter.productId && { productId: oid(filter.productId) }),
      ...(filter.q && {
        batchKey: { $regex: `^${batchKeyOf(filter.q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` },
      }),
    };
    const page = await this.pageIn(scope, where, {
      page: 1,
      limit,
      sortBy: 'expiryDate',
      sortOrder: 'asc',
    });
    return page.items.map(toBatch);
  }

  async findByIds(scope: TenantScope, ids: readonly string[]) {
    return (await this.findIn(scope, { _id: { $in: ids.map(oid) } })).map(toBatch);
  }

  async findByKey(scope: TenantScope, productId: string, batchKey: string) {
    const row = await this.findOneIn(scope, { productId: oid(productId), batchKey });
    return row ? toBatch(row) : null;
  }

  async create(scope: TenantScope, input: BatchInput) {
    const values = {
      productId: oid(input.productId),
      batchNumber: input.batchNumber.trim().replace(/\s+/g, ' '),
      batchKey: batchKeyOf(input.batchNumber),
      expiryDate: input.expiryDate,
      manufacturingDate: input.manufacturingDate,
      cost: input.cost,
    };
    try {
      return toBatch(await this.insertIn(scope, values));
    } catch (error) {
      // Another transaction created the same batch: run again, and find it then.
      return retryOnDuplicate(error);
    }
  }
}

const toBalance = (row: Stored<BalanceRecord>): Balance => ({
  id: row._id.toHexString(),
  locationId: row.locationId.toHexString(),
  productId: row.productId.toHexString(),
  batchId: hex(row.batchId),
  expiryDate: row.expiryDate ?? null,
  ...bucketsFrom(row),
  updatedAt: row.updatedAt,
});

/** Conditions of a stock view; the permitted locations always apply. */
function balanceWhere(scope: LocationScope, filter: BalanceFilter): Record<string, unknown> {
  const all: Record<string, unknown>[] = [atLocations(scope, filter.locationId)];
  if (filter.productIds) all.push({ productId: { $in: filter.productIds.map(oid) } });
  if (filter.batchIds) all.push({ batchId: { $in: filter.batchIds.map(oid) } });
  if (filter.withBatch === true) all.push({ batchId: { $ne: null } });
  if (filter.withBatch === false) all.push({ batchId: null });
  if (filter.expiryFrom || filter.expiryTo) {
    all.push({
      expiryDate: {
        $ne: null,
        ...(filter.expiryFrom && { $gte: filter.expiryFrom }),
        ...(filter.expiryTo && { $lte: filter.expiryTo }),
      },
    });
  }
  if (filter.pairs) {
    all.push({
      $or: filter.pairs.length
        ? filter.pairs.map((p) => ({ locationId: oid(p.locationId), productId: oid(p.productId) }))
        : [{ _id: null }],
    });
  }
  const holding = filter.holding ?? 'held';
  if (holding === 'held') all.push({ $or: BUCKETS.map((b) => ({ [b]: { $gt: 0 } })) });
  if (holding === 'available') all.push({ available: { $gt: 0 } });
  if (holding === 'empty') all.push({ available: { $lte: 0 } });
  return { $and: all };
}

const GROUP_KEYS: Record<BalanceGrouping, readonly ('locationId' | 'productId' | 'batchId')[]> = {
  product: ['productId'],
  location: ['locationId'],
  locationProduct: ['locationId', 'productId'],
  batch: ['productId', 'batchId'],
};

interface TotalsRow {
  _id: { locationId?: Types.ObjectId; productId?: Types.ObjectId; batchId?: Types.ObjectId | null };
  available: number;
  reserved: number;
  damaged: number;
  inTransit: number;
  rows: number;
  expiryDate: string | null;
}

@Injectable()
export class MongoBalanceRepository
  extends TenantScopedRepository<BalanceRecord>
  implements BalanceRepository
{
  constructor(@InjectModel(BALANCE_MODEL) model: Model<BalanceRecord>) {
    super(model);
  }

  async change(scope: TenantScope, key: BalanceKey, expiryDate: string | null, delta: Buckets) {
    const inc = Object.fromEntries(BUCKETS.filter((b) => delta[b] !== 0).map((b) => [b, delta[b]]));
    const decreases = BUCKETS.filter((b) => delta[b] < 0);
    if (decreases.length > 0) {
      // Applies only where every decreased bucket holds enough: never below zero.
      const enough = Object.fromEntries(decreases.map((b) => [b, { $gte: -delta[b] }]));
      const row = await this.incrementIfIn(scope, { ...keyFilter(key), ...enough }, inc);
      return row ? bucketsFrom(row) : null;
    }
    try {
      const row = await this.incrementIn(scope, { ...keyFilter(key), expiryDate }, inc);
      return bucketsFrom(row);
    } catch (error) {
      // Two first receipts of the same balance: run again, and add to the one that won.
      return retryOnDuplicate(error);
    }
  }

  async find(scope: TenantScope, key: BalanceKey) {
    const row = await this.findOneIn(scope, keyFilter(key));
    return row ? toBalance(row) : null;
  }

  async listForProduct(scope: TenantScope, productId: string) {
    return (await this.findIn(scope, { productId: oid(productId) })).map(toBalance);
  }

  async page(scope: LocationScope, filter: BalanceFilter, query: PageQuery<BalanceSort>) {
    const page = await this.pageIn(scope.tenant, balanceWhere(scope, filter), query);
    return { ...page, items: page.items.map(toBalance) };
  }

  async totals(
    scope: LocationScope,
    filter: BalanceFilter,
    grouping: BalanceGrouping,
  ): Promise<BalanceTotals[]> {
    const keys = GROUP_KEYS[grouping];
    const rows = await this.aggregateIn<TotalsRow>(scope.tenant, balanceWhere(scope, filter), [
      {
        $group: {
          _id: Object.fromEntries(keys.map((key) => [key, '$' + key])),
          ...Object.fromEntries(BUCKETS.map((b) => [b, { $sum: '$' + b }])),
          rows: { $sum: 1 },
          expiryDate: { $first: '$expiryDate' },
        },
      },
    ]);
    return rows.map((row) => ({
      locationId: row._id.locationId ? row._id.locationId.toHexString() : null,
      productId: row._id.productId ? row._id.productId.toHexString() : null,
      batchId: row._id.batchId ? row._id.batchId.toHexString() : null,
      expiryDate: grouping === 'batch' ? (row.expiryDate ?? null) : null,
      ...bucketsFrom(row),
      rows: row.rows,
    }));
  }

  countHeldAt(scope: TenantScope, locationId: string) {
    return this.countIn(scope, {
      locationId: oid(locationId),
      $or: BUCKETS.map((b) => ({ [b]: { $gt: 0 } })),
    });
  }

  async existsForProduct(scope: TenantScope, productId: string) {
    return (await this.countIn(scope, { productId: oid(productId) })) > 0;
  }
}

const toMovement = (row: Stored<MovementRecord>): Movement => ({
  id: row._id.toHexString(),
  kind: row.kind,
  locationId: row.locationId.toHexString(),
  productId: row.productId.toHexString(),
  batchId: hex(row.batchId),
  delta: bucketsFrom(row.delta),
  after: bucketsFrom(row.after),
  entered: {
    packagingId: row.entered.packagingId.toHexString(),
    unitId: row.entered.unitId.toHexString(),
    factor: row.entered.factor,
    quantity: row.entered.quantity,
  },
  cost: costOf(row.cost),
  document: {
    type: row.document.type,
    id: row.document.id.toHexString(),
    number: row.document.number,
  },
  actorId: row.actorId.toHexString(),
  createdAt: row.createdAt,
});

@Injectable()
export class MongoMovementRepository
  extends TenantScopedRepository<MovementRecord>
  implements MovementRepository
{
  constructor(@InjectModel(MOVEMENT_MODEL) model: Model<MovementRecord>) {
    super(model);
  }

  async append(scope: TenantScope, movement: Omit<Movement, 'id' | 'createdAt'>) {
    const values = {
      kind: movement.kind,
      ...keyFilter(movement),
      delta: movement.delta,
      after: movement.after,
      entered: {
        packagingId: oid(movement.entered.packagingId),
        unitId: oid(movement.entered.unitId),
        factor: movement.entered.factor,
        quantity: movement.entered.quantity,
      },
      cost: movement.cost,
      document: { ...movement.document, id: oid(movement.document.id) },
      actorId: oid(movement.actorId),
    };
    return toMovement(await this.insertIn(scope, values));
  }

  async listForDocument(scope: TenantScope, { type, id }: DocumentReference) {
    const rows = await this.findIn(scope, { 'document.type': type, 'document.id': oid(id) });
    return rows.map(toMovement);
  }

  async listForProduct(scope: TenantScope, productId: string) {
    return (await this.findIn(scope, { productId: oid(productId) })).map(toMovement);
  }

  async page(scope: LocationScope, filter: MovementFilter, query: PageQuery<'createdAt'>) {
    const where: Record<string, unknown> = {
      ...atLocations(scope, filter.locationId),
      ...(filter.productIds && { productId: { $in: filter.productIds.map(oid) } }),
      ...(filter.batchId && { batchId: oid(filter.batchId) }),
      ...(filter.kind && { kind: filter.kind }),
      ...(filter.documentType && { 'document.type': filter.documentType }),
      ...((filter.from || filter.to) && {
        createdAt: {
          ...(filter.from && { $gte: filter.from }),
          ...(filter.to && { $lt: filter.to }),
        },
      }),
    };
    const page = await this.pageIn(scope.tenant, where, query);
    return { ...page, items: page.items.map(toMovement) };
  }
}

@Injectable()
export class MongoLocationGuardRepository
  extends TenantScopedRepository<GuardRecord>
  implements LocationGuardRepository
{
  constructor(@InjectModel(GUARD_MODEL) model: Model<GuardRecord>) {
    super(model);
  }

  async touch(scope: TenantScope, locationId: string) {
    try {
      await this.incrementIn(scope, { locationId: oid(locationId) }, { version: 1 });
    } catch (error) {
      retryOnDuplicate(error);
    }
  }
}

const toLine = (line: OpeningStockRecord['lines'][number]): OpeningStockLine => ({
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
  cost: costOf(line.cost),
});

const toOpening = (row: Stored<OpeningStockRecord>): OpeningStock => ({
  id: row._id.toHexString(),
  number: row.number,
  locationId: row.locationId.toHexString(),
  note: row.note,
  lines: row.lines.map(toLine),
  currency: row.currency ?? null,
  clientRequestId: row.clientRequestId ?? null,
  postedBy: row.postedBy.toHexString(),
  postedAt: row.postedAt,
});

/** Only the permitted locations, and an asked-for one only if it is permitted. */
export function atLocations(scope: LocationScope, locationId?: string) {
  assertLocationScope(scope);
  const permitted = scope.locationIds;
  if (locationId) {
    const allowed = permitted === 'all' || permitted.includes(locationId);
    return { locationId: allowed ? oid(locationId) : { $in: [] } };
  }
  return permitted === 'all' ? {} : { locationId: { $in: permitted.map(oid) } };
}

@Injectable()
export class MongoOpeningStockRepository
  extends TenantScopedRepository<OpeningStockRecord>
  implements OpeningStockRepository
{
  constructor(@InjectModel(OPENING_STOCK_MODEL) model: Model<OpeningStockRecord>) {
    super(model);
  }

  async page(
    scope: LocationScope,
    query: { page: number; limit: number; sortBy: 'postedAt'; sortOrder: 'asc' | 'desc' },
    filter: { locationId?: string },
  ) {
    const where = { kind: 'opening', ...atLocations(scope, filter.locationId) };
    const page = await this.pageIn(scope.tenant, where, query);
    return { ...page, items: page.items.map(toOpening) };
  }

  async findById(scope: LocationScope, id: string) {
    const where = { _id: oid(id), kind: 'opening', ...atLocations(scope) };
    const row = await this.findOneIn(scope.tenant, where);
    return row ? toOpening(row) : null;
  }

  async findByRequest(scope: TenantScope, clientRequestId: string) {
    const row = await this.findOneIn(scope, { kind: 'opening', clientRequestId });
    return row ? toOpening(row) : null;
  }

  async create(scope: TenantScope, input: Omit<OpeningStock, 'id' | 'postedAt'>) {
    const values = {
      kind: 'opening',
      status: 'posted',
      number: input.number,
      locationId: oid(input.locationId),
      note: input.note,
      lines: input.lines.map((line) => ({
        ...line,
        productId: oid(line.productId),
        packagingId: oid(line.packagingId),
        unitId: oid(line.unitId),
        batchId: line.batchId ? oid(line.batchId) : null,
      })),
      currency: input.currency,
      clientRequestId: input.clientRequestId,
      postedBy: oid(input.postedBy),
      postedAt: new Date(),
    };
    try {
      return toOpening(await this.insertIn(scope, values));
    } catch (error) {
      // The same request posted twice at once: run again, and return the first one then.
      return retryOnDuplicate(error);
    }
  }
}
