import { Injectable } from '@nestjs/common';
import { DomainError, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { locationScopeFor, type LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { maySeeCosts, ProductService } from '../../catalog/application/product.service';
import type { Product } from '../../catalog/domain/product';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import { LocationRepository } from '../../organization/domain/location';
import { SettingsService } from '../../settings/application/settings.service';
import { BatchRepository, type Batch, type BatchCost } from '../domain/batch';
import { MAX_REORDER_LEVEL, ReorderLevelRepository } from '../domain/reorder-level';
import {
  BalanceRepository,
  MovementRepository,
  type Balance,
  type BalanceFilter,
  type BalanceSort,
  type Buckets,
  type Movement,
  type MovementFilter,
} from '../domain/stock';
import {
  classifyExpiry,
  expiryRange,
  stockStatus,
  todayIn,
  valueOf,
  type ExpiryStatus,
  type StockStatus,
} from '../domain/stock-status';

/** A product search, resolved to product ids before stock is read. */
export interface ProductSearch {
  productId?: string;
  /** Part of the name, generic name or SKU. */
  q?: string;
  sku?: string;
  /** Exact barcode or SKU, as scanned. */
  barcode?: string;
  categoryId?: string;
  brandId?: string;
}

export interface StockQuery extends ProductSearch {
  locationId?: string;
  batchNumber?: string;
  status?: StockStatus;
  expiry?: Exclude<ExpiryStatus, 'none'>;
  /** Window for `expiry=expiring` and `ok`; default the company's largest window. */
  withinDays?: number;
}

export interface StockRow extends Buckets {
  readonly id: string;
  readonly locationId: string;
  readonly productId: string;
  readonly productName: string;
  readonly sku: string;
  readonly categoryId: string | null;
  readonly brandId: string | null;
  readonly baseUnitId: string | null;
  readonly batchId: string | null;
  readonly batchNumber: string | null;
  readonly expiryDate: string | null;
  readonly expiryStatus: ExpiryStatus;
  readonly expiryWindow: number | null;
  readonly daysLeft: number | null;
  /** Of the product at this location, all batches together. */
  readonly locationAvailable: number;
  readonly reorderLevel: number | null;
  readonly stockStatus: StockStatus;
  /** Cost per base quantity and value of the available stock; only with costs. */
  readonly unitCost: BatchCost | null;
  readonly value: number | null;
  readonly updatedAt: Date;
}

export interface StockContext {
  readonly today: string;
  readonly windows: readonly number[];
  readonly costsVisible: boolean;
  readonly currency: string | null;
}

export interface MovementView extends Movement {
  readonly productName: string;
  readonly sku: string;
  readonly batchNumber: string | null;
  readonly expiryDate: string | null;
  /** The balance right before the movement. */
  readonly before: Buckets;
  readonly actorName: string | null;
}

/** Product filters match at most this many products; a narrower search finds the rest. */
export const PRODUCT_MATCH_LIMIT = 2000;
/** Low and out-of-stock filters consider at most this many location and product pairs. */
const PAIR_LIMIT = 5000;

const EMPTY: Buckets = { available: 0, reserved: 0, damaged: 0, inTransit: 0 };
const pairKey = (locationId: string, productId: string) => `${locationId}:${productId}`;

/** The cost of one base quantity: the batch cost, else the product's reference purchase cost. */
export function costPerBase(product: Product | undefined, batch: Batch | undefined) {
  if (batch?.cost) return batch.cost;
  const bought = product?.packaging
    .filter((level) => level.purchasable && level.cost !== null)
    .sort((a, b) => a.factor - b.factor)[0];
  return bought ? { amount: bought.cost!, perQuantity: bought.factor } : null;
}

/**
 * Stock views of phase 3d. Reads only: balances, batches and movements written by the ledger.
 * Every read is limited to the locations where the caller holds `inventory.read`; costs and
 * values only with `catalog.costs.read`.
 */
@Injectable()
export class InventoryQueryService {
  constructor(
    private readonly balances: BalanceRepository,
    private readonly movements: MovementRepository,
    private readonly batches: BatchRepository,
    private readonly reorderLevels: ReorderLevelRepository,
    private readonly products: ProductService,
    private readonly settings: SettingsService,
    private readonly users: UserRepository,
    private readonly locations: LocationRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  readScope(access: TenantAccess): LocationScope {
    return locationScopeFor(access, PERMISSION.inventoryRead);
  }

  async context(access: TenantAccess): Promise<StockContext> {
    const settings = await this.settings.get(access.scope);
    return {
      today: todayIn(settings.timeZone),
      windows: settings.expiryWindows,
      costsVisible: maySeeCosts(access),
      currency: settings.currency,
    };
  }

  /** Product ids that match a search; undefined when the search has no product part. */
  async productIds(scope: TenantScope, search: ProductSearch): Promise<string[] | undefined> {
    const sets: string[][] = [];
    if (search.productId) sets.push([search.productId]);
    if (search.barcode) {
      const found = await this.products.lookup(scope, search.barcode).catch(() => null);
      sets.push(found ? [found.product.id] : []);
    }
    const text = [search.q, search.sku].filter((t): t is string => Boolean(t?.trim()));
    if (text.length > 0 || search.categoryId || search.brandId) {
      const page = await this.products.page(
        scope,
        { page: 1, limit: PRODUCT_MATCH_LIMIT, sortBy: 'name', sortOrder: 'asc' },
        { q: text[0]?.trim(), categoryId: search.categoryId, brandId: search.brandId },
      );
      let ids = page.items;
      // A second text (SKU next to a name) narrows further.
      if (text[1]) {
        const sku = text[1].trim().toUpperCase();
        ids = ids.filter((p) => p.sku.toUpperCase().includes(sku));
      }
      sets.push(ids.map((p) => p.id));
    }
    if (sets.length === 0) return undefined;
    return sets.reduce((a, b) => a.filter((id) => b.includes(id)));
  }

  /** The balance filter of a stock query; null when nothing can match. */
  async filterOf(
    access: TenantAccess,
    query: StockQuery,
    context: StockContext,
  ): Promise<BalanceFilter | null> {
    const scope = this.readScope(access);
    const productIds = await this.productIds(access.scope, query);
    if (productIds?.length === 0) return null;
    const filter: { -readonly [K in keyof BalanceFilter]: BalanceFilter[K] } = {
      locationId: query.locationId,
      productIds,
    };
    if (query.batchNumber?.trim()) {
      const found = await this.batches.list(
        access.scope,
        { productId: query.productId, q: query.batchNumber },
        100,
      );
      if (found.length === 0) return null;
      filter.batchIds = found.map((b) => b.id);
    }
    if (query.expiry) {
      const within = query.withinDays ?? Math.max(...context.windows);
      const range = expiryRange(query.expiry, context.today, within);
      filter.expiryFrom = range.from;
      filter.expiryTo = range.to;
      filter.withBatch = true;
    }
    if (query.status) {
      const pairs = await this.pairsWithStatus(scope, filter, query.status);
      if (pairs.length === 0) return null;
      filter.pairs = pairs;
      filter.holding = query.status === 'out' ? 'any' : 'available';
    }
    return filter;
  }

  /** Location and product pairs in a stock status, within the filter. */
  private async pairsWithStatus(scope: LocationScope, filter: BalanceFilter, status: StockStatus) {
    const totals = await this.balances.totals(
      scope,
      { ...filter, holding: 'any' },
      'locationProduct',
    );
    const levels = await this.levelMap(scope, filter);
    const available = new Map(
      totals.map((t) => [pairKey(t.locationId!, t.productId!), t.available]),
    );
    const pairs: { locationId: string; productId: string }[] = [];
    for (const t of totals) {
      const key = pairKey(t.locationId!, t.productId!);
      if (stockStatus(available.get(key) ?? 0, levels.get(key) ?? null) === status) {
        pairs.push({ locationId: t.locationId!, productId: t.productId! });
      }
    }
    return pairs.slice(0, PAIR_LIMIT);
  }

  private async levelMap(scope: LocationScope, filter: BalanceFilter) {
    const levels = await this.reorderLevels.list(scope, {
      locationId: filter.locationId,
      productIds: filter.productIds,
    });
    return new Map(levels.map((l) => [pairKey(l.locationId, l.productId), l.reorderLevel]));
  }

  async page(
    access: TenantAccess,
    query: StockQuery,
    page: PageQuery<BalanceSort>,
  ): Promise<Page<StockRow> & { context: StockContext }> {
    const context = await this.context(access);
    const filter = await this.filterOf(access, query, context);
    if (!filter) return { items: [], total: 0, page: page.page, limit: page.limit, context };
    const found = await this.balances.page(this.readScope(access), filter, page);
    return { ...found, items: await this.rows(access, found.items, context), context };
  }

  /** Stock rows with product, batch, pair totals and reorder levels. */
  async rows(
    access: TenantAccess,
    balances: readonly Balance[],
    context: StockContext,
  ): Promise<StockRow[]> {
    if (balances.length === 0) return [];
    const scope = this.readScope(access);
    const productIds = [...new Set(balances.map((b) => b.productId))];
    const batchIds = [...new Set(balances.map((b) => b.batchId).filter((id) => id !== null))];
    const [products, batches, totals, levels] = await Promise.all([
      this.products.getMany(access.scope, productIds),
      this.batches.findByIds(access.scope, batchIds),
      this.balances.totals(scope, { productIds, holding: 'any' }, 'locationProduct'),
      this.levelMap(scope, { productIds }),
    ]);
    const product = new Map(products.map((p) => [p.id, p]));
    const batch = new Map(batches.map((b) => [b.id, b]));
    const total = new Map(totals.map((t) => [pairKey(t.locationId!, t.productId!), t.available]));
    return balances.map((balance) => {
      const p = product.get(balance.productId);
      const b = balance.batchId ? batch.get(balance.batchId) : undefined;
      const key = pairKey(balance.locationId, balance.productId);
      const locationAvailable = total.get(key) ?? 0;
      const reorderLevel = levels.get(key) ?? null;
      const expiry = classifyExpiry(balance.expiryDate, context.today, context.windows);
      const unitCost = context.costsVisible ? costPerBase(p, b) : null;
      return {
        id: balance.id,
        locationId: balance.locationId,
        productId: balance.productId,
        productName: p?.name ?? '',
        sku: p?.sku ?? '',
        categoryId: p?.categoryId ?? null,
        brandId: p?.brandId ?? null,
        baseUnitId: p?.baseUnitId ?? null,
        batchId: balance.batchId,
        batchNumber: b?.batchNumber ?? null,
        expiryDate: balance.expiryDate,
        available: balance.available,
        reserved: balance.reserved,
        damaged: balance.damaged,
        inTransit: balance.inTransit,
        expiryStatus: expiry.status,
        expiryWindow: expiry.window,
        daysLeft: expiry.daysLeft,
        locationAvailable,
        reorderLevel,
        stockStatus: stockStatus(locationAvailable, reorderLevel),
        unitCost,
        value: unitCost ? valueOf(balance.available, unitCost) : null,
        updatedAt: balance.updatedAt,
      };
    });
  }

  /** Key figures of the overview, at the permitted locations or one of them. */
  async overview(access: TenantAccess, locationId?: string) {
    const context = await this.context(access);
    const scope = this.readScope(access);
    const base: BalanceFilter = { locationId, holding: 'any' };
    const [pairs, levels] = await Promise.all([
      this.balances.totals(scope, base, 'locationProduct'),
      this.levelMap(scope, base),
    ]);
    const available = new Map(
      pairs.map((t) => [pairKey(t.locationId!, t.productId!), t.available]),
    );
    // A reorder level without any stock yet is out of stock too.
    for (const key of levels.keys()) if (!available.has(key)) available.set(key, 0);
    const inStock = new Set<string>();
    let lowStock = 0;
    const outPairs: string[] = [];
    for (const [key, quantity] of available) {
      const status = stockStatus(quantity, levels.get(key) ?? null);
      if (quantity > 0) inStock.add(key.split(':')[1]!);
      if (status === 'low') lowStock++;
      if (status === 'out') outPairs.push(key);
    }
    // Only active products count as out of stock; inactive ones are not expected to have any.
    const outProducts = [...new Set(outPairs.map((key) => key.split(':')[1]!))];
    const active = new Set(
      (await this.products.getMany(access.scope, outProducts))
        .filter((p) => p.status === 'active')
        .map((p) => p.id),
    );
    const outOfStock = outPairs.filter((key) => active.has(key.split(':')[1]!)).length;

    const count = async (range: { from?: string; to?: string }) =>
      (
        await this.balances.page(
          scope,
          { locationId, holding: 'available', expiryFrom: range.from, expiryTo: range.to },
          { page: 1, limit: 1, sortBy: 'updatedAt', sortOrder: 'desc' },
        )
      ).total;
    const windows = [...context.windows].sort((a, b) => b - a);
    const expiring = await Promise.all(
      windows.map(async (days) => ({
        days,
        batches: await count(expiryRange('expiring', context.today, days)),
      })),
    );
    const expired = await count(expiryRange('expired', context.today, 0));

    return {
      productsInStock: inStock.size,
      totalAvailable: pairs.reduce((sum, t) => sum + t.available, 0),
      totalInTransit: pairs.reduce((sum, t) => sum + t.inTransit, 0),
      lowStock,
      outOfStock,
      expiring,
      expired,
      totalValue: context.costsVisible ? await this.valueOf(access, base) : null,
      costsVisible: context.costsVisible,
      currency: context.currency,
      today: context.today,
      windows: context.windows,
    };
  }

  /** Value of the available stock: batch costs, else reference purchase costs. */
  async valueOf(access: TenantAccess, filter: BalanceFilter): Promise<number> {
    const groups = await this.balances.totals(
      this.readScope(access),
      { ...filter, holding: 'available' },
      'batch',
    );
    const batchIds = groups.map((g) => g.batchId).filter((id) => id !== null);
    const productIds = [...new Set(groups.map((g) => g.productId!))];
    const [batches, products] = await Promise.all([
      this.batches.findByIds(access.scope, batchIds),
      this.products.getMany(access.scope, productIds),
    ]);
    const batch = new Map(batches.map((b) => [b.id, b]));
    const product = new Map(products.map((p) => [p.id, p]));
    return groups.reduce((sum, g) => {
      const cost = costPerBase(
        product.get(g.productId!),
        g.batchId ? batch.get(g.batchId) : undefined,
      );
      return sum + (cost ? valueOf(g.available, cost) : 0);
    }, 0);
  }

  /** Stock of one product at every permitted location, per batch, with recent movements. */
  async productStock(access: TenantAccess, productId: string) {
    const product = await this.products.get(access.scope, productId);
    const context = await this.context(access);
    const scope = this.readScope(access);
    const [found, totals, levels, recent] = await Promise.all([
      this.balances.page(
        scope,
        { productIds: [productId], holding: 'held' },
        { page: 1, limit: 500, sortBy: 'expiryDate', sortOrder: 'asc' },
      ),
      this.balances.totals(scope, { productIds: [productId], holding: 'any' }, 'locationProduct'),
      this.levelMap(scope, { productIds: [productId] }),
      this.movements.page(
        scope,
        { productIds: [productId] },
        { page: 1, limit: 20, sortBy: 'createdAt', sortOrder: 'desc' },
      ),
    ]);
    const atLocation = new Map(totals.map((t) => [t.locationId!, t]));
    for (const key of levels.keys()) {
      const locationId = key.split(':')[0]!;
      if (!atLocation.has(locationId)) {
        atLocation.set(locationId, {
          ...EMPTY,
          locationId,
          productId,
          batchId: null,
          expiryDate: null,
          rows: 0,
        });
      }
    }
    const rows = await this.rows(access, found.items, context);
    const locations = [...atLocation.values()].map((t) => {
      const reorderLevel = levels.get(pairKey(t.locationId!, productId)) ?? null;
      return {
        locationId: t.locationId!,
        available: t.available,
        reserved: t.reserved,
        damaged: t.damaged,
        inTransit: t.inTransit,
        reorderLevel,
        stockStatus: stockStatus(t.available, reorderLevel),
        value: context.costsVisible
          ? rows
              .filter((r) => r.locationId === t.locationId)
              .reduce((sum, r) => sum + (r.value ?? 0), 0)
          : null,
      };
    });
    return {
      product,
      locations,
      rows,
      movements: await this.movementViews(access, recent.items),
      context,
    };
  }

  async movementPage(
    access: TenantAccess,
    search: ProductSearch & Omit<MovementFilter, 'productIds'>,
    page: PageQuery<'createdAt'>,
  ): Promise<Page<MovementView>> {
    const productIds = await this.productIds(access.scope, search);
    if (productIds?.length === 0)
      return { items: [], total: 0, page: page.page, limit: page.limit };
    const filter: MovementFilter = {
      locationId: search.locationId,
      productIds,
      batchId: search.batchId,
      kind: search.kind,
      documentType: search.documentType,
      from: search.from,
      to: search.to,
    };
    const found = await this.movements.page(this.readScope(access), filter, page);
    return { ...found, items: await this.movementViews(access, found.items) };
  }

  /** Movements with product, batch, the balance before, and the name of who caused them. */
  async movementViews(access: TenantAccess, movements: readonly Movement[]) {
    if (movements.length === 0) return [];
    const productIds = [...new Set(movements.map((m) => m.productId))];
    const batchIds = [...new Set(movements.map((m) => m.batchId).filter((id) => id !== null))];
    const actorIds = [...new Set(movements.map((m) => m.actorId))];
    const [products, batches, users] = await Promise.all([
      this.products.getMany(access.scope, productIds),
      this.batches.findByIds(access.scope, batchIds),
      this.users.findByIds(actorIds),
    ]);
    const product = new Map(products.map((p) => [p.id, p]));
    const batch = new Map(batches.map((b) => [b.id, b]));
    const user = new Map(users.map((u) => [u.id, u.displayName]));
    return movements.map((m): MovementView => ({
      ...m,
      productName: product.get(m.productId)?.name ?? '',
      sku: product.get(m.productId)?.sku ?? '',
      batchNumber: m.batchId ? (batch.get(m.batchId)?.batchNumber ?? null) : null,
      expiryDate: m.batchId ? (batch.get(m.batchId)?.expiryDate ?? null) : null,
      before: {
        available: m.after.available - m.delta.available,
        reserved: m.after.reserved - m.delta.reserved,
        damaged: m.after.damaged - m.delta.damaged,
        inTransit: m.after.inTransit - m.delta.inTransit,
      },
      actorName: user.get(m.actorId) ?? null,
    }));
  }

  /** Display names of users, for documents. */
  async userNames(ids: readonly string[]): Promise<Map<string, string>> {
    const users = await this.users.findByIds([...new Set(ids)]);
    return new Map(users.map((u) => [u.id, u.displayName]));
  }

  /** Needs `inventory.adjust` at the location; 0 removes the threshold. */
  setReorderLevel(
    actor: TenantActor,
    input: { locationId: string; productId: string; reorderLevel: number },
  ) {
    if (!Number.isSafeInteger(input.reorderLevel) || input.reorderLevel < 0) {
      throw new DomainError('validation', 'REORDER_LEVEL_INVALID', 'Enter a whole number');
    }
    if (input.reorderLevel > MAX_REORDER_LEVEL) {
      throw new DomainError('validation', 'REORDER_LEVEL_INVALID', 'The reorder level is too big');
    }
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const adjust = locationScopeFor(actor.tenant, PERMISSION.inventoryAdjust);
      const location = await this.locations.findById(adjust, input.locationId);
      if (!location) throw notFound('Location');
      await this.products.get(scope, input.productId);
      const level = await this.reorderLevels.set(
        scope,
        location.id,
        input.productId,
        input.reorderLevel,
      );
      const entry = auditEntry(actor, 'stock.reorder-level-set', 'product', input.productId, {
        locationId: location.id,
        reorderLevel: input.reorderLevel,
      });
      await this.audit.recordTenant(scope, entry);
      return level;
    });
  }
}
