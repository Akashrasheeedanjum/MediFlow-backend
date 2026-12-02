import { Injectable } from '@nestjs/common';
import { locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { CategoryService } from '../../catalog/application/category.service';
import { ProductService } from '../../catalog/application/product.service';
import { UnitService } from '../../catalog/application/unit.service';
import type { Product } from '../../catalog/domain/product';
import { LocationRepository } from '../../organization/domain/location';
import type { AdjustmentReason } from '../domain/adjustment';
import { BatchRepository } from '../domain/batch';
import type { CsvValue } from '../domain/csv';
import { ReorderLevelRepository } from '../domain/reorder-level';
import {
  BalanceRepository,
  type BalanceFilter,
  type BalanceTotals,
  type MovementKind,
} from '../domain/stock';
import { classifyExpiry, stockStatus, valueOf, type ExpiryStatus } from '../domain/stock-status';
import { outstanding, type TransferStatus } from '../domain/transfer';
import {
  costPerBase,
  InventoryQueryService,
  type ProductSearch,
  type StockContext,
} from './inventory-query.service';
import { StockAdjustmentService } from './stock-adjustment.service';
import { StockTransferService } from './stock-transfer.service';

export const REPORTS = [
  'stock-by-product',
  'stock-by-location',
  'stock-by-category',
  'stock-by-batch',
  'expiry',
  'movements',
  'adjustments',
  'transfers',
  'low-stock',
] as const;
export type ReportName = (typeof REPORTS)[number];

export interface ReportFilter extends ProductSearch {
  locationId?: string;
  batchNumber?: string;
  kind?: MovementKind;
  reason?: AdjustmentReason;
  transferStatus?: TransferStatus;
  expiry?: Exclude<ExpiryStatus, 'none'>;
  withinDays?: number;
  /** Inclusive start and exclusive end; for movements, adjustments and transfers. */
  from?: Date;
  to?: Date;
}

export interface ReportColumn {
  readonly key: string;
  readonly header: string;
  /** Cost or value: left out for callers without `catalog.costs.read`. */
  readonly cost?: boolean;
}

export type ReportRow = Record<string, CsvValue>;

interface Chunk {
  readonly rows: ReportRow[];
  /** Records the report counts: groups, balances, movements or documents. */
  readonly total: number;
}

interface Source {
  readonly columns: readonly ReportColumn[];
  next(page: number, limit: number): Promise<Chunk>;
}

/** Exports stop here; narrower filters export the rest. */
export const MAX_EXPORT_ROWS = 50_000;
const EXPORT_PAGE = 500;

const col = (key: string, header: string, cost = false): ReportColumn => ({ key, header, cost });
const QUANTITIES = [
  col('available', 'Available'),
  col('reserved', 'Reserved'),
  col('damaged', 'Damaged'),
  col('inTransit', 'In transit'),
];
const day = (date: Date | null) => (date ? date.toISOString() : null);

/** Sorts and slices groups that were computed at once. */
function sliced(rows: ReportRow[]): Source['next'] {
  return (page, limit) =>
    Promise.resolve({ rows: rows.slice((page - 1) * limit, page * limit), total: rows.length });
}

/**
 * Inventory reports of phase 3g. Each report reads through the same services and location
 * scopes as the screens, so a report and its CSV export never show more than the API does; cost
 * and value columns only with `catalog.costs.read`.
 */
@Injectable()
export class InventoryReportService {
  constructor(
    private readonly stock: InventoryQueryService,
    private readonly adjustments: StockAdjustmentService,
    private readonly transfers: StockTransferService,
    private readonly products: ProductService,
    private readonly categories: CategoryService,
    private readonly units: UnitService,
    private readonly batches: BatchRepository,
    private readonly locations: LocationRepository,
    private readonly balances: BalanceRepository,
    private readonly reorderLevels: ReorderLevelRepository,
  ) {}

  async page(
    access: TenantAccess,
    report: ReportName,
    filter: ReportFilter,
    page: number,
    limit: number,
  ) {
    const { source, context } = await this.source(access, report, filter);
    const chunk = await source.next(page, limit);
    return {
      columns: this.visible(source.columns, context),
      rows: chunk.rows.map((row) => this.strip(row, source.columns, context)),
      total: chunk.total,
      page,
      limit,
      costsVisible: context.costsVisible,
    };
  }

  /** Header first, then rows page by page; never more than MAX_EXPORT_ROWS rows in memory. */
  async *export(
    access: TenantAccess,
    report: ReportName,
    filter: ReportFilter,
  ): AsyncGenerator<CsvValue[]> {
    const { source, context } = await this.source(access, report, filter);
    const columns = this.visible(source.columns, context);
    yield columns.map((c) => c.header);
    let written = 0;
    for (let page = 1; written < MAX_EXPORT_ROWS; page++) {
      const chunk = await source.next(page, EXPORT_PAGE);
      for (const row of chunk.rows.slice(0, MAX_EXPORT_ROWS - written)) {
        yield columns.map((c) => row[c.key]);
        written++;
      }
      if (chunk.rows.length < EXPORT_PAGE || page * EXPORT_PAGE >= chunk.total) break;
    }
  }

  private visible(columns: readonly ReportColumn[], context: StockContext) {
    return columns
      .filter((c) => context.costsVisible || !c.cost)
      .map(({ key, header }) => ({ key, header }));
  }

  /** Cost values never leave the service for callers without the permission. */
  private strip(row: ReportRow, columns: readonly ReportColumn[], context: StockContext) {
    if (context.costsVisible) return row;
    const copy = { ...row };
    for (const c of columns) if (c.cost) delete copy[c.key];
    return copy;
  }

  private async source(access: TenantAccess, report: ReportName, filter: ReportFilter) {
    const context = await this.stock.context(access);
    const names = await this.names(access);
    const build: Record<ReportName, () => Promise<Source>> = {
      'stock-by-product': () => this.byProduct(access, filter, context, names),
      'stock-by-location': () => this.byLocation(access, filter, context, names),
      'stock-by-category': () => this.byCategory(access, filter, context, names),
      'stock-by-batch': () => this.byBatch(access, filter, context, names),
      expiry: () => this.expiry(access, filter, context, names),
      movements: () => this.movements(access, filter, names),
      adjustments: () => Promise.resolve(this.adjustmentLines(access, filter, names)),
      transfers: () => Promise.resolve(this.transferLines(access, filter, names)),
      'low-stock': () => this.lowStock(access, filter, names),
    };
    return { source: await build[report](), context };
  }

  /** Location, category and unit names. Locations without `locations.read` show their id. */
  private async names(access: TenantAccess) {
    const scope = locationScopeFor(access, PERMISSION.locationsRead);
    const location = new Map<string, { code: string; name: string }>();
    for (let page = 1; page <= 50; page++) {
      const found = await this.locations.page(
        scope,
        { page, limit: 100, sortBy: 'name', sortOrder: 'asc' },
        {},
      );
      for (const l of found.items) location.set(l.id, { code: l.code, name: l.name });
      if (page * 100 >= found.total) break;
    }
    const [categories, units] = await Promise.all([
      this.categories.list(access.scope),
      this.units.list(access.scope),
    ]);
    return {
      location: (id: string | null) => (id ? (location.get(id)?.name ?? id) : null),
      locationCode: (id: string | null) => (id ? (location.get(id)?.code ?? '') : null),
      category: new Map(categories.map((c) => [c.id, c.name])),
      unit: new Map(units.map((u) => [u.id, u.code])),
    };
  }

  /** The stock filter of a report; null when nothing can match. */
  private stockFilter(access: TenantAccess, filter: ReportFilter, context: StockContext) {
    return this.stock.filterOf(
      access,
      {
        ...filter,
        status: undefined,
        expiry: filter.expiry,
        withinDays: filter.withinDays,
      },
      context,
    );
  }

  private async productMap(access: TenantAccess, ids: readonly string[]) {
    const products = await this.products.getMany(access.scope, [...new Set(ids)]);
    return new Map(products.map((p) => [p.id, p]));
  }

  /** Value of available stock per product, from batch or reference costs. */
  private async valuesByProduct(
    access: TenantAccess,
    filter: BalanceFilter,
    products: ReadonlyMap<string, Product>,
  ) {
    const groups = await this.balances.totals(
      this.stock.readScope(access),
      { ...filter, holding: 'available' },
      'batch',
    );
    const batchIds = groups.map((g) => g.batchId).filter((id) => id !== null);
    const batch = new Map(
      (await this.batches.findByIds(access.scope, batchIds)).map((b) => [b.id, b]),
    );
    const values = new Map<string, number>();
    for (const g of groups) {
      const cost = costPerBase(
        products.get(g.productId!),
        g.batchId ? batch.get(g.batchId) : undefined,
      );
      const value = cost ? valueOf(g.available, cost) : 0;
      values.set(g.productId!, (values.get(g.productId!) ?? 0) + value);
    }
    return values;
  }

  private async totals(
    access: TenantAccess,
    filter: BalanceFilter,
    grouping: 'product' | 'location' | 'batch',
  ) {
    return this.balances.totals(this.stock.readScope(access), filter, grouping);
  }

  private quantities(t: BalanceTotals): ReportRow {
    return {
      available: t.available,
      reserved: t.reserved,
      damaged: t.damaged,
      inTransit: t.inTransit,
    };
  }

  private async byProduct(
    access: TenantAccess,
    filter: ReportFilter,
    context: StockContext,
    names: Awaited<ReturnType<InventoryReportService['names']>>,
  ): Promise<Source> {
    const columns = [
      col('sku', 'SKU'),
      col('product', 'Product'),
      col('category', 'Category'),
      col('unit', 'Base unit'),
      ...QUANTITIES,
      col('locations', 'Balances'),
      col('value', 'Stock value (minor units)', true),
    ];
    const balanceFilter = await this.stockFilter(access, filter, context);
    if (!balanceFilter) return { columns, next: sliced([]) };
    const groups = await this.totals(access, balanceFilter, 'product');
    const products = await this.productMap(
      access,
      groups.map((g) => g.productId!),
    );
    const values = context.costsVisible
      ? await this.valuesByProduct(access, balanceFilter, products)
      : new Map<string, number>();
    const rows = groups
      .map((g) => {
        const p = products.get(g.productId!);
        return {
          sku: p?.sku ?? '',
          product: p?.name ?? g.productId,
          category: p?.categoryId ? (names.category.get(p.categoryId) ?? '') : '',
          unit: p?.baseUnitId ? (names.unit.get(p.baseUnitId) ?? '') : '',
          ...this.quantities(g),
          locations: g.rows,
          value: values.get(g.productId!) ?? 0,
        };
      })
      .sort((a, b) => String(a.product).localeCompare(String(b.product)));
    return { columns, next: sliced(rows) };
  }

  private async byLocation(
    access: TenantAccess,
    filter: ReportFilter,
    context: StockContext,
    names: Awaited<ReturnType<InventoryReportService['names']>>,
  ): Promise<Source> {
    const columns = [
      col('code', 'Location code'),
      col('location', 'Location'),
      ...QUANTITIES,
      col('balances', 'Balances'),
      col('value', 'Stock value (minor units)', true),
    ];
    const balanceFilter = await this.stockFilter(access, filter, context);
    if (!balanceFilter) return { columns, next: sliced([]) };
    const groups = await this.totals(access, balanceFilter, 'location');
    const rows: ReportRow[] = [];
    for (const g of groups) {
      rows.push({
        code: names.locationCode(g.locationId),
        location: names.location(g.locationId),
        ...this.quantities(g),
        balances: g.rows,
        value: context.costsVisible
          ? await this.stock.valueOf(access, { ...balanceFilter, locationId: g.locationId! })
          : null,
      });
    }
    rows.sort((a, b) => String(a.location).localeCompare(String(b.location)));
    return { columns, next: sliced(rows) };
  }

  private async byCategory(
    access: TenantAccess,
    filter: ReportFilter,
    context: StockContext,
    names: Awaited<ReturnType<InventoryReportService['names']>>,
  ): Promise<Source> {
    const columns = [
      col('category', 'Category'),
      col('products', 'Products'),
      ...QUANTITIES,
      col('value', 'Stock value (minor units)', true),
    ];
    const balanceFilter = await this.stockFilter(access, filter, context);
    if (!balanceFilter) return { columns, next: sliced([]) };
    const groups = await this.totals(access, balanceFilter, 'product');
    const products = await this.productMap(
      access,
      groups.map((g) => g.productId!),
    );
    const values = context.costsVisible
      ? await this.valuesByProduct(access, balanceFilter, products)
      : new Map<string, number>();
    const byCategory = new Map<string, ReportRow & { products: number }>();
    for (const g of groups) {
      const categoryId = products.get(g.productId!)?.categoryId ?? null;
      const key = categoryId ?? '';
      const row = byCategory.get(key) ?? {
        category: categoryId ? (names.category.get(categoryId) ?? categoryId) : 'No category',
        products: 0,
        available: 0,
        reserved: 0,
        damaged: 0,
        inTransit: 0,
        value: 0,
      };
      row.products += 1;
      for (const b of ['available', 'reserved', 'damaged', 'inTransit'] as const) {
        row[b] = (row[b] as number) + g[b];
      }
      row.value = (row.value as number) + (values.get(g.productId!) ?? 0);
      byCategory.set(key, row);
    }
    const rows = [...byCategory.values()].sort((a, b) =>
      String(a.category).localeCompare(String(b.category)),
    );
    return { columns, next: sliced(rows) };
  }

  private async byBatch(
    access: TenantAccess,
    filter: ReportFilter,
    context: StockContext,
    names: Awaited<ReturnType<InventoryReportService['names']>>,
  ): Promise<Source> {
    void names;
    const columns = [
      col('sku', 'SKU'),
      col('product', 'Product'),
      col('batch', 'Batch number'),
      col('expiry', 'Expiry date'),
      col('expiryStatus', 'Expiry status'),
      ...QUANTITIES,
      col('locations', 'Locations'),
      col('value', 'Stock value (minor units)', true),
    ];
    const balanceFilter = await this.stockFilter(access, filter, context);
    if (!balanceFilter) return { columns, next: sliced([]) };
    const groups = await this.totals(access, { ...balanceFilter, withBatch: true }, 'batch');
    const products = await this.productMap(
      access,
      groups.map((g) => g.productId!),
    );
    const batches = new Map(
      (
        await this.batches.findByIds(
          access.scope,
          groups.map((g) => g.batchId!),
        )
      ).map((b) => [b.id, b]),
    );
    const rows = groups
      .map((g) => {
        const p = products.get(g.productId!);
        const b = batches.get(g.batchId!);
        const cost = costPerBase(p, b);
        return {
          sku: p?.sku ?? '',
          product: p?.name ?? g.productId,
          batch: b?.batchNumber ?? '',
          expiry: b?.expiryDate ?? g.expiryDate,
          expiryStatus: classifyExpiry(
            b?.expiryDate ?? g.expiryDate,
            context.today,
            context.windows,
          ).status,
          ...this.quantities(g),
          locations: g.rows,
          value: cost ? valueOf(g.available, cost) : 0,
        };
      })
      .sort(
        (a, b) =>
          String(a.expiry).localeCompare(String(b.expiry)) ||
          String(a.product).localeCompare(String(b.product)),
      );
    return { columns, next: sliced(rows) };
  }

  private async expiry(
    access: TenantAccess,
    filter: ReportFilter,
    context: StockContext,
    names: Awaited<ReturnType<InventoryReportService['names']>>,
  ): Promise<Source> {
    const columns = [
      col('expiry', 'Expiry date'),
      col('daysLeft', 'Days left'),
      col('status', 'Expiry status'),
      col('sku', 'SKU'),
      col('product', 'Product'),
      col('batch', 'Batch number'),
      col('location', 'Location'),
      col('available', 'Available'),
      col('value', 'Stock value (minor units)', true),
    ];
    const balanceFilter = await this.stockFilter(access, filter, context);
    if (!balanceFilter) return { columns, next: sliced([]) };
    const where: BalanceFilter = { ...balanceFilter, withBatch: true, holding: 'available' };
    return {
      columns,
      next: async (page, limit) => {
        const found = await this.balances.page(this.stock.readScope(access), where, {
          page,
          limit,
          sortBy: 'expiryDate',
          sortOrder: 'asc',
        });
        const rows = await this.stock.rows(access, found.items, context);
        return {
          total: found.total,
          rows: rows.map((r) => ({
            expiry: r.expiryDate,
            daysLeft: r.daysLeft,
            status: r.expiryStatus,
            sku: r.sku,
            product: r.productName,
            batch: r.batchNumber,
            location: names.location(r.locationId),
            available: r.available,
            value: r.value,
          })),
        };
      },
    };
  }

  private async movements(
    access: TenantAccess,
    filter: ReportFilter,
    names: Awaited<ReturnType<InventoryReportService['names']>>,
  ): Promise<Source> {
    const columns = [
      col('date', 'Date'),
      col('document', 'Document'),
      col('kind', 'Movement'),
      col('location', 'Location'),
      col('sku', 'SKU'),
      col('product', 'Product'),
      col('batch', 'Batch number'),
      col('availableChange', 'Available change'),
      col('inTransitChange', 'In transit change'),
      col('availableBefore', 'Available before'),
      col('availableAfter', 'Available after'),
      col('user', 'User'),
    ];
    let batchId: string | undefined;
    if (filter.batchNumber?.trim()) {
      const found = await this.batches.list(
        access.scope,
        { productId: filter.productId, q: filter.batchNumber },
        1,
      );
      if (found.length === 0) return { columns, next: sliced([]) };
      batchId = found[0]!.id;
    }
    return {
      columns,
      next: async (page, limit) => {
        const found = await this.stock.movementPage(
          access,
          { ...filter, batchId },
          { page, limit, sortBy: 'createdAt', sortOrder: 'desc' },
        );
        return {
          total: found.total,
          rows: found.items.map((m) => ({
            date: day(m.createdAt),
            document: m.document.number,
            kind: m.kind,
            location: names.location(m.locationId),
            sku: m.sku,
            product: m.productName,
            batch: m.batchNumber,
            availableChange: m.delta.available,
            inTransitChange: m.delta.inTransit,
            availableBefore: m.before.available,
            availableAfter: m.after.available,
            user: m.actorName,
          })),
        };
      },
    };
  }

  private adjustmentLines(
    access: TenantAccess,
    filter: ReportFilter,
    names: Awaited<ReturnType<InventoryReportService['names']>>,
  ): Source {
    const columns = [
      col('date', 'Posted'),
      col('number', 'Number'),
      col('location', 'Location'),
      col('reason', 'Reason'),
      col('direction', 'Direction'),
      col('sku', 'SKU'),
      col('product', 'Product'),
      col('batch', 'Batch number'),
      col('quantity', 'Quantity (base units)'),
      col('user', 'User'),
      col('note', 'Note'),
    ];
    return {
      columns,
      next: async (page, limit) => {
        const found = await this.adjustments.page(
          access,
          { page, limit, sortBy: 'postedAt', sortOrder: 'desc' },
          {
            locationId: filter.locationId,
            reason: filter.reason,
            productId: filter.productId,
            from: filter.from,
            to: filter.to,
          },
        );
        const users = await this.stock.userNames(found.items.map((d) => d.postedBy));
        return {
          total: found.total,
          rows: found.items.flatMap((d) =>
            d.lines
              .filter((l) => !filter.productId || l.productId === filter.productId)
              .map((l) => ({
                date: day(d.postedAt),
                number: d.number,
                location: names.location(d.locationId),
                reason: d.reason,
                direction: l.direction,
                sku: l.sku,
                product: l.productName,
                batch: l.batchNumber,
                quantity: (l.direction === 'decrease' ? -1 : 1) * l.baseQuantity,
                user: users.get(d.postedBy) ?? null,
                note: d.note,
              })),
          ),
        };
      },
    };
  }

  private transferLines(
    access: TenantAccess,
    filter: ReportFilter,
    names: Awaited<ReturnType<InventoryReportService['names']>>,
  ): Source {
    const columns = [
      col('created', 'Created'),
      col('number', 'Number'),
      col('status', 'Status'),
      col('source', 'From'),
      col('destination', 'To'),
      col('sku', 'SKU'),
      col('product', 'Product'),
      col('batch', 'Batch number'),
      col('quantity', 'Quantity (base units)'),
      col('dispatched', 'Dispatched'),
      col('received', 'Received'),
      col('returned', 'Returned'),
      col('inTransit', 'In transit'),
    ];
    return {
      columns,
      next: async (page, limit) => {
        const found = await this.transfers.page(
          access,
          { page, limit, sortBy: 'createdAt', sortOrder: 'desc' },
          {
            locationId: filter.locationId,
            status: filter.transferStatus,
            productId: filter.productId,
            from: filter.from,
            to: filter.to,
          },
        );
        return {
          total: found.total,
          rows: found.items.flatMap((t) =>
            t.lines
              .filter((l) => !filter.productId || l.productId === filter.productId)
              .map((l) => ({
                created: day(t.createdAt),
                number: t.number,
                status: t.status,
                source: names.location(t.sourceLocationId),
                destination: names.location(t.destinationLocationId),
                sku: l.sku,
                product: l.productName,
                batch: l.batchNumber,
                quantity: l.baseQuantity,
                dispatched: l.dispatched,
                received: l.received,
                returned: l.returned,
                inTransit: outstanding(l),
              })),
          ),
        };
      },
    };
  }

  private async lowStock(
    access: TenantAccess,
    filter: ReportFilter,
    names: Awaited<ReturnType<InventoryReportService['names']>>,
  ): Promise<Source> {
    const columns = [
      col('location', 'Location'),
      col('sku', 'SKU'),
      col('product', 'Product'),
      col('available', 'Available'),
      col('reorderLevel', 'Reorder level'),
      col('shortfall', 'Below reorder level by'),
      col('status', 'Stock status'),
    ];
    const productIds = await this.stock.productIds(access.scope, filter);
    if (productIds?.length === 0) return { columns, next: sliced([]) };
    const scope = this.stock.readScope(access);
    const levels = await this.reorderLevels.list(scope, {
      locationId: filter.locationId,
      productIds,
    });
    const totals = await this.balances.totals(
      scope,
      {
        locationId: filter.locationId,
        productIds: [...new Set(levels.map((l) => l.productId))],
        holding: 'any',
      },
      'locationProduct',
    );
    const available = new Map(totals.map((t) => [`${t.locationId}:${t.productId}`, t.available]));
    const products = await this.productMap(
      access,
      levels.map((l) => l.productId),
    );
    const rows = levels
      .map((l) => {
        const quantity = available.get(`${l.locationId}:${l.productId}`) ?? 0;
        return {
          location: names.location(l.locationId),
          sku: products.get(l.productId)?.sku ?? '',
          product: products.get(l.productId)?.name ?? l.productId,
          available: quantity,
          reorderLevel: l.reorderLevel,
          shortfall: l.reorderLevel - quantity,
          status: stockStatus(quantity, l.reorderLevel),
        };
      })
      .filter((r) => r.status !== 'in_stock')
      .sort((a, b) => b.shortfall - a.shortfall);
    return { columns, next: sliced(rows) };
  }
}
