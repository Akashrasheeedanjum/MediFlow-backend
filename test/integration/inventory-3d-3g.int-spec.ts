import { Types } from 'mongoose';
import { DomainError } from '../../src/core/contracts/domain-error';
import { TenantStarterData } from '../../src/core/contracts/tenant-starter-data';
import type { TenantActor } from '../../src/core/tenancy/actor';
import { issueTenantScope, type TenantScope } from '../../src/core/tenancy/tenant-scope';
import { phase3dTo3g } from '../../src/infrastructure/database/migrations/0008-phase-3d-3g';
import {
  PERMISSION,
  TENANT_PERMISSIONS,
} from '../../src/modules/access-control/domain/constants/permission-catalog';
import { CategoryService } from '../../src/modules/catalog/application/category.service';
import {
  ProductService,
  type ProductInput,
} from '../../src/modules/catalog/application/product.service';
import { UnitService } from '../../src/modules/catalog/application/unit.service';
import type { Product } from '../../src/modules/catalog/domain/product';
import { InventoryQueryService } from '../../src/modules/inventory/application/inventory-query.service';
import { InventoryReportService } from '../../src/modules/inventory/application/inventory-report.service';
import { OpeningStockService } from '../../src/modules/inventory/application/opening-stock.service';
import { StockAdjustmentService } from '../../src/modules/inventory/application/stock-adjustment.service';
import { StockTransferService } from '../../src/modules/inventory/application/stock-transfer.service';
import { BatchRepository } from '../../src/modules/inventory/domain/batch';
import { csvRow } from '../../src/modules/inventory/domain/csv';
import { BalanceRepository, MovementRepository } from '../../src/modules/inventory/domain/stock';
import { LocationService } from '../../src/modules/organization/application/location.service';
import { SettingsService } from '../../src/modules/settings/application/settings.service';
import { createDatabaseContext, type DatabaseContext } from '../utils/database-context';

const id = () => new Types.ObjectId().toHexString();

function actorOf(
  scope: TenantScope,
  permissions: readonly string[] = TENANT_PERMISSIONS,
  locations = new Map<string, ReadonlySet<string>>(),
): TenantActor {
  return {
    userId: id(),
    email: 'owner@example.test',
    emailVerified: true,
    isPlatformUser: false,
    requestId: 'test',
    ip: '127.0.0.1',
    tenant: {
      scope,
      membershipId: id(),
      isOwner: permissions === TENANT_PERMISSIONS,
      permissions: new Set(permissions),
      locations,
    },
  };
}

const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof DomainError ? error.code : String(error);
  }
};

describe('inventory 3d to 3g', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  const balances = () => db.get(BalanceRepository);
  const movements = () => db.get(MovementRepository);
  const adjustments = () => db.get(StockAdjustmentService);
  const transfers = () => db.get(StockTransferService);
  const locations = () => db.get(LocationService);
  let n = 0;

  /** A company with two branches and an active product with batches, 500 tablets at MAIN. */
  async function company(name = 'Paracetamol') {
    const scope = issueTenantScope(id());
    const actor = actorOf(scope);
    await db.get(TenantStarterData).create(scope);
    await db.get(SettingsService).update(actor, {
      currency: 'PKR',
      timeZone: 'UTC',
      pricesIncludeTax: false,
      taxRounding: 'line',
    });
    const units = await db.get(UnitService).list(scope);
    const unit = (code: string) => units.find((u) => u.code === code)!.id;
    const category = await db
      .get(CategoryService)
      .create(actor, { name: `C${++n}`, description: '', parentId: null });
    const branch = (code: string) =>
      locations().create(actor, {
        type: 'branch',
        code,
        name: code,
        phone: '',
        email: '',
        address: '',
        city: '',
        openingHours: [],
      });
    const main = await branch('MAIN');
    const north = await branch('NORTH');
    const input = (extra: Partial<ProductInput> = {}): ProductInput => ({
      name: `${name} ${++n}`,
      sku: `P-${++n}`,
      genericName: 'Paracetamol',
      brandId: null,
      categoryId: category.id,
      manufacturer: '',
      dosageForm: 'tablet',
      strength: '500 mg',
      description: '',
      baseUnitId: unit('TAB'),
      taxClassId: null,
      packaging: [
        {
          unitId: unit('TAB'),
          factor: 1,
          sellable: true,
          purchasable: false,
          price: 500,
          barcode: null,
          status: 'active',
        },
        {
          unitId: unit('BOX'),
          factor: 100,
          sellable: true,
          purchasable: true,
          price: 45_000,
          barcode: null,
          status: 'active',
        },
      ],
      currency: 'PKR',
      ...extra,
    });
    const product = await db.get(ProductService).create(actor, input(), 'active');
    const opening = await db.get(OpeningStockService).post(actor, {
      locationId: main.id,
      note: '',
      currency: 'PKR',
      clientRequestId: null,
      lines: [
        {
          productId: product.id,
          packagingId: box(product).id,
          quantity: 5,
          batchNumber: 'L-1',
          expiryDate: '2030-03-31',
          cost: 30_000,
        },
      ],
    });
    const batchId = opening.lines[0]!.batchId!;
    return { scope, actor, main, north, product, batchId, input };
  }
  type Company = Awaited<ReturnType<typeof company>>;

  const box = (p: Product) => p.packaging.find((l) => l.factor === 100)!;
  const tab = (p: Product) => p.packaging.find((l) => l.factor === 1)!;
  const stockAt = async (c: Company, locationId: string) => {
    const found = await balances().find(c.scope, {
      locationId,
      productId: c.product.id,
      batchId: c.batchId,
    });
    return found ?? { available: 0, inTransit: 0 };
  };
  const adjust = (
    c: Company,
    direction: 'increase' | 'decrease',
    quantity: number,
    extra: { clientRequestId?: string; actor?: TenantActor; locationId?: string } = {},
  ) =>
    adjustments().post(extra.actor ?? c.actor, {
      locationId: extra.locationId ?? c.main.id,
      reason: 'count_correction',
      note: '',
      clientRequestId: extra.clientRequestId ?? null,
      lines: [
        {
          direction,
          productId: c.product.id,
          packagingId: tab(c.product).id,
          quantity,
          batchId: c.batchId,
        },
      ],
    });
  const draft = (c: Company, quantity = 2, extra: { clientRequestId?: string } = {}) =>
    transfers().create(c.actor, {
      sourceLocationId: c.main.id,
      destinationLocationId: c.north.id,
      note: '',
      clientRequestId: extra.clientRequestId ?? null,
      lines: [
        {
          productId: c.product.id,
          packagingId: box(c.product).id,
          quantity,
          batchId: c.batchId,
        },
      ],
    });
  const documentMovements = async (c: Company, type: string, documentId: string) =>
    (await movements().listForProduct(c.scope, c.product.id)).filter(
      (m) => m.document.type === type && m.document.id === documentId,
    );

  describe('stock views (3d)', () => {
    it('shows only permitted locations and never another company’s stock', async () => {
      const c = await company();
      await adjust(c, 'increase', 7, { locationId: c.north.id });
      const query = db.get(InventoryQueryService);
      const page = { page: 1, limit: 20, sortBy: 'updatedAt', sortOrder: 'desc' } as const;
      const all = await query.page(c.actor.tenant, {}, page);
      expect(all.items.map((r) => r.locationId).sort()).toEqual([c.main.id, c.north.id].sort());

      const atMain = actorOf(
        c.scope,
        [],
        new Map([[c.main.id, new Set([PERMISSION.inventoryRead])]]),
      );
      const scoped = await query.page(atMain.tenant, {}, page);
      expect(scoped.items.map((r) => r.locationId)).toEqual([c.main.id]);
      const asked = await query.page(atMain.tenant, { locationId: c.north.id }, page);
      expect(asked.items).toHaveLength(0);

      const other = await company();
      const foreign = await query.page(other.actor.tenant, { productId: c.product.id }, page);
      expect(foreign.items).toHaveLength(0);
      const movementsSeen = await query.movementPage(
        atMain.tenant,
        {},
        { page: 1, limit: 50, sortBy: 'createdAt', sortOrder: 'desc' },
      );
      expect(movementsSeen.items.every((m) => m.locationId === c.main.id)).toBe(true);
    });

    it('hides costs and values without catalog.costs.read', async () => {
      const c = await company();
      const query = db.get(InventoryQueryService);
      const page = { page: 1, limit: 20, sortBy: 'updatedAt', sortOrder: 'desc' } as const;
      const withCosts = await query.page(c.actor.tenant, {}, page);
      expect(withCosts.items[0]).toMatchObject({ value: 150_000, unitCost: { amount: 30_000 } });
      expect((await query.overview(c.actor.tenant)).totalValue).toBe(150_000);

      const reader = actorOf(c.scope, [PERMISSION.inventoryRead]);
      const without = await query.page(reader.tenant, {}, page);
      expect(without.items[0]).toMatchObject({ value: null, unitCost: null });
      expect((await query.overview(reader.tenant)).totalValue).toBeNull();
      const report = await db
        .get(InventoryReportService)
        .page(reader.tenant, 'stock-by-product', {}, 1, 20);
      expect(report.columns.map((col) => col.key)).not.toContain('value');
      expect(Object.keys(report.rows[0]!)).not.toContain('value');
    });

    it('classes stock as low and out against reorder levels and filters by them', async () => {
      const c = await company();
      const query = db.get(InventoryQueryService);
      await query.setReorderLevel(c.actor, {
        locationId: c.main.id,
        productId: c.product.id,
        reorderLevel: 600,
      });
      await query.setReorderLevel(c.actor, {
        locationId: c.north.id,
        productId: c.product.id,
        reorderLevel: 10,
      });
      const overview = await query.overview(c.actor.tenant);
      expect(overview).toMatchObject({ lowStock: 1, outOfStock: 1, productsInStock: 1 });
      const page = { page: 1, limit: 20, sortBy: 'updatedAt', sortOrder: 'desc' } as const;
      const low = await query.page(c.actor.tenant, { status: 'low' }, page);
      expect(low.items.map((r) => [r.locationId, r.stockStatus])).toEqual([[c.main.id, 'low']]);
      const expiring = await query.page(c.actor.tenant, { expiry: 'expired' }, page);
      expect(expiring.items).toHaveLength(0);
    });
  });

  describe('adjustments (3e)', () => {
    it('increases and decreases stock through the ledger, with ADJ numbers', async () => {
      const c = await company();
      const up = await adjust(c, 'increase', 30);
      expect(up.number).toBe('ADJ-MAIN-000002');
      expect((await stockAt(c, c.main.id)).available).toBe(530);
      const down = await adjust(c, 'decrease', 100);
      expect((await stockAt(c, c.main.id)).available).toBe(430);
      const moved = await documentMovements(c, 'stock-adjustment', down.id);
      expect(moved).toHaveLength(1);
      expect(moved[0]).toMatchObject({
        kind: 'adjustment',
        delta: { available: -100 },
        after: { available: 430 },
      });
    });

    it('never lets stock go negative, and posts nothing of a refused document', async () => {
      const c = await company();
      expect(await codeOf(adjust(c, 'decrease', 501))).toBe('INSUFFICIENT_STOCK');
      expect((await stockAt(c, c.main.id)).available).toBe(500);
      const results = await Promise.allSettled([
        adjust(c, 'decrease', 300),
        adjust(c, 'decrease', 300),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((await stockAt(c, c.main.id)).available).toBe(200);
    });

    it('posts a repeated request once, also in parallel', async () => {
      const c = await company();
      const requestId = `adj-${id()}`;
      const [a, b] = await Promise.all([
        adjust(c, 'decrease', 10, { clientRequestId: requestId }),
        adjust(c, 'decrease', 10, { clientRequestId: requestId }),
      ]);
      expect(a.id).toBe(b.id);
      const again = await adjust(c, 'decrease', 10, { clientRequestId: requestId });
      expect(again.id).toBe(a.id);
      expect((await stockAt(c, c.main.id)).available).toBe(490);
      expect(await documentMovements(c, 'stock-adjustment', a.id)).toHaveLength(1);
    });

    it('checks reason, batch and product, and the location permission', async () => {
      const c = await company();
      const other = await company();
      const base = {
        locationId: c.main.id,
        note: '',
        clientRequestId: null,
        lines: [
          {
            direction: 'increase' as const,
            productId: c.product.id,
            packagingId: tab(c.product).id,
            quantity: 1,
            batchId: other.batchId,
          },
        ],
      };
      expect(await codeOf(adjustments().post(c.actor, { ...base, reason: 'damaged' }))).toBe(
        'ADJUSTMENT_INVALID',
      );
      const error = await adjustments()
        .post(c.actor, { ...base, reason: 'count_correction' })
        .catch((e: DomainError) => e);
      expect((error as DomainError).details).toEqual([{ line: 0, code: 'BATCH_NOT_FOUND' }]);
      expect(await codeOf(adjustments().post(c.actor, { ...base, reason: 'other' }))).toBe(
        'ADJUSTMENT_INVALID',
      );
      const readerAtMain = actorOf(
        c.scope,
        [PERMISSION.inventoryRead],
        new Map([[c.north.id, new Set([PERMISSION.inventoryAdjust])]]),
      );
      expect(await codeOf(adjust(c, 'increase', 1, { actor: readerAtMain }))).toBe('NOT_FOUND');
    });
  });

  describe('transfers (3f)', () => {
    it('moves no stock as a draft, then dispatches, receives in parts and completes', async () => {
      const c = await company();
      const t = await draft(c, 3);
      expect(t).toMatchObject({ status: 'draft', number: 'TRF-MAIN-000001' });
      expect((await stockAt(c, c.main.id)).available).toBe(500);

      const sent = await transfers().dispatch(c.actor, t.id);
      expect(sent.status).toBe('dispatched');
      expect((await stockAt(c, c.main.id)).available).toBe(200);
      expect(await stockAt(c, c.north.id)).toMatchObject({ available: 0, inTransit: 300 });

      const line = sent.lines[0]!.id;
      const part = await transfers().receive(c.actor, t.id, {
        clientRequestId: `rcv-${id()}`,
        note: '',
        lines: [{ lineId: line, quantity: 120 }],
      });
      expect(part.status).toBe('partially_received');
      expect(await stockAt(c, c.north.id)).toMatchObject({ available: 120, inTransit: 180 });

      const rest = await transfers().receive(c.actor, t.id, {
        clientRequestId: null,
        note: '',
        lines: [{ lineId: line, quantity: 180 }],
      });
      expect(rest.status).toBe('received');
      expect(rest.lines[0]).toMatchObject({ dispatched: 300, received: 300, returned: 0 });
      expect(await stockAt(c, c.north.id)).toMatchObject({ available: 300, inTransit: 0 });
      expect(await documentMovements(c, 'stock-transfer', t.id)).toHaveLength(4);
    });

    it('never dispatches or receives twice', async () => {
      const c = await company();
      const t = await draft(c, 1);
      const [a, b] = await Promise.all([
        transfers().dispatch(c.actor, t.id),
        transfers().dispatch(c.actor, t.id),
      ]);
      expect([a.status, b.status]).toEqual(['dispatched', 'dispatched']);
      await transfers().dispatch(c.actor, t.id);
      expect((await stockAt(c, c.main.id)).available).toBe(400);
      expect(await documentMovements(c, 'stock-transfer', t.id)).toHaveLength(2);

      const receipt = {
        clientRequestId: `rcv-${id()}`,
        note: '',
        lines: [{ lineId: a.lines[0]!.id, quantity: 40 }],
      };
      await Promise.allSettled([
        transfers().receive(c.actor, t.id, receipt),
        transfers().receive(c.actor, t.id, receipt),
      ]);
      await transfers().receive(c.actor, t.id, receipt);
      const after = await transfers().get(c.actor.tenant, t.id);
      expect(after.receipts).toHaveLength(1);
      expect(after.lines[0]!.received).toBe(40);
      expect(await stockAt(c, c.north.id)).toMatchObject({ available: 40, inTransit: 60 });
    });

    it('refuses invalid quantities and receipts above what is in transit', async () => {
      const c = await company();
      expect(await codeOf(draft(c, 0))).toBe('TRANSFER_INVALID');
      const tooMuch = await draft(c, 6);
      expect(await codeOf(transfers().dispatch(c.actor, tooMuch.id))).toBe('INSUFFICIENT_STOCK');
      expect((await transfers().get(c.actor.tenant, tooMuch.id)).status).toBe('draft');
      expect((await stockAt(c, c.main.id)).available).toBe(500);

      const t = await transfers().dispatch(c.actor, (await draft(c, 1)).id);
      const receive = (quantity: number) =>
        transfers().receive(c.actor, t.id, {
          clientRequestId: null,
          note: '',
          lines: [{ lineId: t.lines[0]!.id, quantity }],
        });
      expect(await codeOf(receive(101))).toBe('RECEIPT_INVALID');
      expect(await codeOf(receive(0))).toBe('RECEIPT_INVALID');
      // Two receipts of the whole remainder at once: only one fits.
      const results = await Promise.allSettled([receive(100), receive(100)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await stockAt(c, c.north.id)).toMatchObject({ available: 100, inTransit: 0 });
    });

    it('cancels a draft without stock and returns what is in transit after dispatch', async () => {
      const c = await company();
      const d = await draft(c, 1);
      expect((await transfers().cancel(c.actor, d.id, 'not needed')).status).toBe('cancelled');
      expect(await codeOf(transfers().dispatch(c.actor, d.id))).toBe('TRANSFER_CANCELLED');

      const t = await transfers().dispatch(c.actor, (await draft(c, 2)).id);
      await transfers().receive(c.actor, t.id, {
        clientRequestId: null,
        note: '',
        lines: [{ lineId: t.lines[0]!.id, quantity: 50 }],
      });
      const cancelled = await transfers().cancel(c.actor, t.id, 'short shipment');
      expect(cancelled.lines[0]).toMatchObject({ dispatched: 200, received: 50, returned: 150 });
      expect((await stockAt(c, c.main.id)).available).toBe(450);
      expect(await stockAt(c, c.north.id)).toMatchObject({ available: 50, inTransit: 0 });
      await transfers().cancel(c.actor, t.id, '');
      expect((await stockAt(c, c.main.id)).available).toBe(450);
    });

    it('needs transfers.manage at the source and transfers.receive at the destination', async () => {
      const c = await company();
      const northOnly = actorOf(
        c.scope,
        [PERMISSION.inventoryRead],
        new Map([[c.north.id, new Set([PERMISSION.transfersManage])]]),
      );
      const asNorth = transfers().create(northOnly, {
        sourceLocationId: c.main.id,
        destinationLocationId: c.north.id,
        note: '',
        clientRequestId: null,
        lines: [
          {
            productId: c.product.id,
            packagingId: box(c.product).id,
            quantity: 1,
            batchId: c.batchId,
          },
        ],
      });
      expect(await codeOf(asNorth)).toBe('NOT_FOUND');
      const t = await transfers().dispatch(c.actor, (await draft(c, 1)).id);
      const receiver = actorOf(
        c.scope,
        [PERMISSION.inventoryRead],
        new Map([[c.main.id, new Set([PERMISSION.transfersReceive])]]),
      );
      const wrongEnd = transfers().receive(receiver, t.id, {
        clientRequestId: null,
        note: '',
        lines: [{ lineId: t.lines[0]!.id, quantity: 1 }],
      });
      expect(await codeOf(wrongEnd)).toBe('TRANSFER_FORBIDDEN');
      // Another company finds neither the transfer nor its adjustments.
      const other = await company();
      expect(await codeOf(transfers().get(other.actor.tenant, t.id))).toBe('NOT_FOUND');
      expect(await codeOf(transfers().dispatch(other.actor, t.id))).toBe('NOT_FOUND');
      const foreign = await transfers().page(
        other.actor.tenant,
        { page: 1, limit: 10, sortBy: 'createdAt', sortOrder: 'desc' },
        {},
      );
      expect(foreign.total).toBe(0);
    });
  });

  describe('rule R3 with transfers', () => {
    it('guards both ends: inactive locations and open transfers', async () => {
      const c = await company();
      await locations().setStatus(c.actor, c.north.id, 'inactive');
      expect(await codeOf(draft(c))).toBe('LOCATION_INACTIVE');
      await locations().setStatus(c.actor, c.north.id, 'active');
      const t = await draft(c, 1);
      expect(await codeOf(locations().setStatus(c.actor, c.north.id, 'inactive'))).toBe(
        'LOCATION_HAS_OPEN_TRANSFERS',
      );
      await transfers().dispatch(c.actor, t.id);
      // Stock in transit counts as held at the destination.
      expect(await codeOf(locations().setStatus(c.actor, c.north.id, 'inactive'))).toBe(
        'LOCATION_HAS_STOCK',
      );
      await transfers().cancel(c.actor, t.id, '');
      await locations().setStatus(c.actor, c.north.id, 'inactive');
      expect((await locations().get(c.actor.tenant, c.north.id)).status).toBe('inactive');
    });

    it('never lets a transfer creation and the deactivation of either end both succeed', async () => {
      for (let round = 0; round < 4; round++) {
        for (const end of ['north', 'main'] as const) {
          const c = await company();
          if (end === 'main') {
            // The source holds stock; empty it so that only the transfer can block it.
            await adjust(c, 'decrease', 500);
          }
          const results = await Promise.allSettled([
            end === 'north' ? draft(c, 1) : draft(c, 1).catch(() => null),
            locations().setStatus(c.actor, c[end].id, 'inactive'),
          ]);
          const location = await locations().get(c.actor.tenant, c[end].id);
          const open = await transfers().page(
            c.actor.tenant,
            { page: 1, limit: 10, sortBy: 'createdAt', sortOrder: 'desc' },
            { status: 'draft' },
          );
          expect(location.status === 'inactive' && open.total > 0).toBe(false);
          expect(results.length).toBe(2);
        }
      }
    });

    it('never lets a receipt and a deactivation of the destination both succeed', async () => {
      for (let round = 0; round < 4; round++) {
        const c = await company();
        const t = await transfers().dispatch(c.actor, (await draft(c, 1)).id);
        await Promise.allSettled([
          transfers().receive(c.actor, t.id, {
            clientRequestId: null,
            note: '',
            lines: [{ lineId: t.lines[0]!.id, quantity: 100 }],
          }),
          locations().setStatus(c.actor, c.north.id, 'inactive'),
        ]);
        const north = await locations().get(c.actor.tenant, c.north.id);
        const held = await stockAt(c, c.north.id);
        // Received stock is held there, so the deactivation must have lost.
        expect(north.status === 'inactive' && held.available + held.inTransit > 0).toBe(false);
      }
    });
  });

  describe('reports and export (3g)', () => {
    it('exports CSV with the same scope, cost columns only with costs, formulas defused', async () => {
      const c = await company('=HYPERLINK("x")');
      const reports = db.get(InventoryReportService);
      const csv = async (actor: TenantActor) => {
        const rows: unknown[][] = [];
        for await (const row of reports.export(actor.tenant, 'stock-by-product', {})) {
          rows.push(row);
        }
        return rows;
      };
      const full = await csv(c.actor);
      expect(full[0]).toContain('Stock value (minor units)');
      expect(full).toHaveLength(2);
      const reader = await csv(actorOf(c.scope, [PERMISSION.inventoryRead]));
      expect(reader[0]).not.toContain('Stock value (minor units)');
      expect(reader[1]).toHaveLength(reader[0]!.length);
      const nobody = await csv(actorOf(c.scope, [], new Map()));
      expect(nobody).toHaveLength(1);

      expect(csvRow(full[1] as never)).toContain(`"'=HYPERLINK(""x"")`);
      expect(csvRow(['-1+2', '@cmd', 'plain', -5, null])).toBe(`"'-1+2","'@cmd","plain",-5,\r\n`);
    });

    it('reports movements, adjustments and transfers with their filters', async () => {
      const c = await company();
      await adjust(c, 'decrease', 5);
      const t = await transfers().dispatch(c.actor, (await draft(c, 1)).id);
      const reports = db.get(InventoryReportService);
      const adj = await reports.page(c.actor.tenant, 'adjustments', { reason: 'damaged' }, 1, 20);
      expect(adj.rows).toHaveLength(0);
      const all = await reports.page(c.actor.tenant, 'adjustments', {}, 1, 20);
      expect(all.rows[0]).toMatchObject({ reason: 'count_correction', quantity: -5 });
      const tr = await reports.page(
        c.actor.tenant,
        'transfers',
        { transferStatus: 'dispatched' },
        1,
        20,
      );
      expect(tr.rows[0]).toMatchObject({ number: t.number, inTransit: 100 });
      const moves = await reports.page(
        c.actor.tenant,
        'movements',
        { kind: 'transfer-dispatch' },
        1,
        20,
      );
      expect(moves.total).toBe(2);
    });
  });

  describe('migration 0008', () => {
    it('grants transfer permissions to starting roles only and can run again', async () => {
      const roles = db.connection.collection('roles');
      const tenantId = new Types.ObjectId();
      await roles.insertMany([
        { tenantId, key: 'branch-manager', name: 'BM', permissions: ['inventory.read'] },
        { tenantId, key: 'pharmacist', name: 'Ph', permissions: [] },
        { tenantId, key: 'cashier', name: 'Ca', permissions: [] },
        { tenantId, key: 'custom', name: 'Custom', permissions: ['inventory.read'] },
      ]);
      await phase3dTo3g.up(db.connection);
      await phase3dTo3g.up(db.connection);
      const byKey = async (key: string) =>
        ((await roles.findOne({ tenantId, key }))?.permissions as string[]).sort();
      expect(await byKey('branch-manager')).toEqual([
        'inventory.read',
        'transfers.manage',
        'transfers.receive',
      ]);
      expect(await byKey('pharmacist')).toEqual(['transfers.receive']);
      expect(await byKey('cashier')).toEqual([]);
      expect(await byKey('custom')).toEqual(['inventory.read']);
      const collections = (await db.connection.db!.listCollections().toArray()).map((c) => c.name);
      expect(collections).toEqual(
        expect.arrayContaining(['stock_transfers', 'stock_reorder_levels']),
      );
      // The database refuses a negative in-transit bucket.
      await expect(
        db.connection.collection('stock_balances').insertOne({
          tenantId,
          locationId: new Types.ObjectId(),
          productId: new Types.ObjectId(),
          inTransit: -1,
        }),
      ).rejects.toThrow();
    });
  });

  it('keeps every batch of a product in one identity across transfers (rule R1)', async () => {
    const c = await company();
    const t = await transfers().dispatch(c.actor, (await draft(c, 1)).id);
    await transfers().receive(c.actor, t.id, {
      clientRequestId: null,
      note: '',
      lines: [{ lineId: t.lines[0]!.id, quantity: 100 }],
    });
    const batches = await db.get(BatchRepository).list(c.scope, { productId: c.product.id }, 10);
    expect(batches).toHaveLength(1);
    const all = await balances().listForProduct(c.scope, c.product.id);
    expect(all.every((b) => b.batchId === c.batchId)).toBe(true);
  });
});
