import { Types } from 'mongoose';
import { DomainError } from '../../src/core/contracts/domain-error';
import { TenantStarterData } from '../../src/core/contracts/tenant-starter-data';
import { TransactionRunner } from '../../src/core/contracts/transaction-runner';
import type { TenantActor } from '../../src/core/tenancy/actor';
import { issueTenantScope, type TenantScope } from '../../src/core/tenancy/tenant-scope';
import { phase3c } from '../../src/infrastructure/database/migrations/0007-phase-3c';
import { TENANT_PERMISSIONS } from '../../src/modules/access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../src/modules/audit/domain/audit-log';
import { CategoryService } from '../../src/modules/catalog/application/category.service';
import {
  ProductService,
  type ProductInput,
} from '../../src/modules/catalog/application/product.service';
import { UnitService } from '../../src/modules/catalog/application/unit.service';
import type { Product } from '../../src/modules/catalog/domain/product';
import { BatchService } from '../../src/modules/inventory/application/batch.service';
import { BatchRepository } from '../../src/modules/inventory/domain/batch';
import { InventoryLedger } from '../../src/modules/inventory/application/inventory-ledger';
import {
  OpeningStockService,
  type OpeningInput,
} from '../../src/modules/inventory/application/opening-stock.service';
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
const fulfilled = (results: PromiseSettledResult<unknown>[]) =>
  results.filter((r) => r.status === 'fulfilled').length;

describe('inventory persistence', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  const opening = () => db.get(OpeningStockService);
  const products = () => db.get(ProductService);
  const balances = () => db.get(BalanceRepository);
  let n = 0;

  /** A company with a currency, two branches and an active product with batches. */
  async function company() {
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
      db.get(LocationService).create(actor, {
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
    const productInput = (extra: Partial<ProductInput> = {}): ProductInput => ({
      name: `Paracetamol ${++n}`,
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
    const product = (extra: Partial<ProductInput> = {}) =>
      products().create(actor, productInput(extra), 'active');
    return { scope, actor, main, north, unit, productInput, product };
  }
  type Company = Awaited<ReturnType<typeof company>>;

  const box = (p: Product) => p.packaging.find((l) => l.factor === 100)!;
  const post = (c: Company, p: Product, extra: Partial<OpeningInput> = {}, line = {}) =>
    opening().post(c.actor, {
      locationId: c.main.id,
      note: '',
      currency: null,
      clientRequestId: null,
      lines: [
        {
          productId: p.id,
          packagingId: box(p).id,
          quantity: 2,
          batchNumber: 'L-1',
          expiryDate: '2027-03-31',
          ...line,
        },
      ],
      ...extra,
    });
  const stockAt = async (c: Company, locationId: string, productId: string) =>
    (await balances().listForProduct(c.scope, productId))
      .filter((b) => b.locationId === locationId)
      .reduce((sum, b) => sum + b.available + b.reserved + b.damaged, 0);

  describe('opening stock', () => {
    it('posts stock in base units with a number, a batch, movements and an audit entry', async () => {
      const c = await company();
      const p = await c.product();
      const document = await post(c, p);
      expect(document.number).toBe('ADJ-MAIN-000001');
      expect(document.lines[0]).toMatchObject({
        sku: p.sku,
        factor: 100,
        quantity: 2,
        baseQuantity: 200,
        batchNumber: 'L-1',
        expiryDate: '2027-03-31',
      });
      expect(await stockAt(c, c.main.id, p.id)).toBe(200);
      const movements = await db.get(MovementRepository).listForProduct(c.scope, p.id);
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({
        kind: 'opening',
        delta: { available: 200, reserved: 0, damaged: 0 },
        after: { available: 200, reserved: 0, damaged: 0 },
        entered: { factor: 100, quantity: 2 },
        document: { type: 'opening-stock', number: 'ADJ-MAIN-000001' },
      });
      const log = await db
        .get(AuditLog)
        .pageTenant(c.scope, { page: 1, limit: 20, sortBy: 'createdAt', sortOrder: 'desc' });
      expect(log.items.map((e) => e.action)).toEqual(
        expect.arrayContaining(['stock.opening-posted', 'product.packaging-locked']),
      );
      expect((await post(c, p)).number).toBe('ADJ-MAIN-000002');
    });

    it('keeps stock of products without batches without a batch', async () => {
      const c = await company();
      const p = await c.product({ tracksBatches: false });
      await post(c, p, {}, { batchNumber: null, expiryDate: null });
      const [balance] = await balances().listForProduct(c.scope, p.id);
      expect(balance).toMatchObject({ batchId: null, expiryDate: null, available: 200 });
      expect(await codeOf(post(c, p))).toBe('OPENING_STOCK_INVALID');
    });

    it('refuses invalid lines all at once, and drafts', async () => {
      const c = await company();
      const p = await c.product();
      const draft = await products().create(c.actor, c.productInput(), 'draft');
      const error = await opening()
        .post(c.actor, {
          locationId: c.main.id,
          note: '',
          currency: null,
          clientRequestId: null,
          lines: [
            {
              productId: p.id,
              packagingId: box(p).id,
              quantity: 1.5,
              batchNumber: 'L',
              expiryDate: '2027-01-01',
            },
            {
              productId: draft.id,
              packagingId: box(draft).id,
              quantity: 1,
              batchNumber: 'L',
              expiryDate: '2027-01-01',
            },
            { productId: p.id, packagingId: box(p).id, quantity: 1, expiryDate: '2027-02-30' },
          ],
        })
        .catch((e: DomainError) => e);
      expect((error as DomainError).details).toEqual([
        { line: 0, code: 'QUANTITY_INVALID' },
        { line: 1, code: 'PRODUCT_NOT_ACTIVE' },
        { line: 2, code: 'BATCH_NUMBER_REQUIRED' },
        { line: 2, code: 'EXPIRY_REQUIRED' },
      ]);
      expect(await balances().existsForProduct(c.scope, p.id)).toBe(false);
    });

    it('returns the first document for a repeated request, also in parallel', async () => {
      const c = await company();
      const p = await c.product();
      const request = { clientRequestId: `req-${id()}` };
      const first = await post(c, p, request);
      expect((await post(c, p, request)).id).toBe(first.id);
      const parallel = { clientRequestId: `req-${id()}` };
      const results = await Promise.all([1, 2, 3, 4].map(() => post(c, p, parallel)));
      expect(new Set(results.map((r) => r.id)).size).toBe(1);
      expect(await stockAt(c, c.main.id, p.id)).toBe(400);
    });

    it('records costs only with the permission and the company currency', async () => {
      const c = await company();
      const p = await c.product();
      const withCost = (actor: TenantActor, currency: string | null) =>
        opening().post(actor, {
          locationId: c.main.id,
          note: '',
          currency,
          clientRequestId: null,
          lines: [
            {
              productId: p.id,
              packagingId: box(p).id,
              quantity: 1,
              batchNumber: 'C1',
              expiryDate: '2027-01-31',
              cost: 30_000,
            },
          ],
        });
      const clerk = actorOf(c.scope, ['inventory.read', 'inventory.adjust', 'catalog.read']);
      expect(await codeOf(withCost(clerk, 'PKR'))).toBe('COSTS_FORBIDDEN');
      expect(await codeOf(withCost(c.actor, 'USD'))).toBe('CURRENCY_MISMATCH');
      const document = await withCost(c.actor, 'PKR');
      expect(document.lines[0]!.cost).toEqual({ amount: 30_000, perQuantity: 100 });
      const [batch] = await db.get(BatchService).list(c.scope, { productId: p.id });
      expect(batch!.cost).toEqual({ amount: 30_000, perQuantity: 100 });
    });
  });

  describe('rule R1: batch numbers are unique per product', () => {
    it('reuses a batch for the same number in any case, and refuses other dates', async () => {
      const c = await company();
      const p = await c.product();
      await post(c, p, {}, { batchNumber: 'ab 1' });
      await post(c, p, {}, { batchNumber: ' AB  1 ' });
      expect(await db.get(BatchService).list(c.scope, { productId: p.id })).toHaveLength(1);
      expect(await codeOf(post(c, p, {}, { batchNumber: 'AB 1', expiryDate: '2028-01-31' }))).toBe(
        'BATCH_EXPIRY_MISMATCH',
      );
      // The same number on another product is another batch.
      const other = await c.product();
      await post(c, other, {}, { batchNumber: 'AB 1', expiryDate: '2029-01-31' });
      expect(await db.get(BatchService).list(c.scope, { productId: other.id })).toHaveLength(1);
    });

    it('creates one batch when many first receipts of it run in parallel', async () => {
      const c = await company();
      const p = await c.product();
      const results = await Promise.allSettled(
        [1, 2, 3, 4, 5, 6].map(() => post(c, p, {}, { batchNumber: 'PAR-1' })),
      );
      expect(fulfilled(results)).toBe(6);
      expect(await db.get(BatchService).list(c.scope, { productId: p.id })).toHaveLength(1);
      expect(await stockAt(c, c.main.id, p.id)).toBe(1200);
      const rows = await db.connection
        .collection('batches')
        .countDocuments({ productId: new Types.ObjectId(p.id) });
      expect(rows).toBe(1);
    });

    it('retries a transaction that lost the race to create the batch', async () => {
      const c = await company();
      const p = await c.product();
      // Called directly: stock documents also meet on the product, which hides this race.
      const results = await Promise.allSettled(
        [1, 2, 3, 4, 5, 6].map(() =>
          db.get(TransactionRunner).run(() =>
            db.get(BatchService).ensure(c.scope, 0, {
              productId: p.id,
              batchNumber: 'RACE-1',
              expiryDate: '2027-06-30',
              manufacturingDate: null,
              cost: null,
            }),
          ),
        ),
      );
      expect(fulfilled(results)).toBe(6);
      const ids = results.map((r) => (r as PromiseFulfilledResult<{ id: string }>).value.id);
      expect(new Set(ids).size).toBe(1);
    });

    it('runs again when another transaction committed the batch after this one began', async () => {
      const c = await company();
      const p = await c.product();
      const input = {
        productId: p.id,
        batchNumber: 'LATE-1',
        expiryDate: '2027-06-30',
        manufacturingDate: null,
        cost: null,
      };
      let attempts = 0;
      const batch = await db.get(TransactionRunner).run(async () => {
        attempts += 1;
        // The snapshot is taken here, before the other batch exists.
        await db.get(BatchRepository).findByKey(c.scope, p.id, 'LATE-1');
        if (attempts === 1) {
          // Committed outside this transaction, as by another request.
          await db.connection.collection('batches').insertOne({
            tenantId: new Types.ObjectId(c.scope.tenantId),
            productId: new Types.ObjectId(p.id),
            batchNumber: 'LATE-1',
            batchKey: 'LATE-1',
            expiryDate: '2027-06-30',
            manufacturingDate: null,
            cost: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
        return db.get(BatchService).ensure(c.scope, 0, input);
      });
      expect(attempts).toBe(2);
      expect(batch.batchNumber).toBe('LATE-1');
      expect(await db.get(BatchService).list(c.scope, { productId: p.id })).toHaveLength(1);
    });

    it('is enforced by the database itself', async () => {
      const indexes = await db.connection.collection('batches').indexes();
      expect(indexes).toContainEqual(
        expect.objectContaining({ key: { tenantId: 1, productId: 1, batchKey: 1 }, unique: true }),
      );
    });
  });

  describe('rule R2: batch tracking is fixed once stock exists', () => {
    it('refuses the change after the first stock, and allows it before', async () => {
      const c = await company();
      const p = await c.product();
      const toggled = await products().update(c.actor, p.id, p.version, {
        ...c.productInput({ sku: p.sku, tracksBatches: false }),
        packaging: p.packaging.map((l) => ({ ...l })),
      });
      expect(toggled.tracksBatches).toBe(false);
      await post(c, toggled, {}, { batchNumber: null, expiryDate: null });
      const after = await products().get(c.scope, p.id);
      expect(after.stockStarted).toBe(true);
      const edit = products().update(c.actor, p.id, after.version, {
        ...c.productInput({ sku: p.sku, tracksBatches: true }),
        packaging: after.packaging.map((l) => ({ ...l })),
      });
      expect(await codeOf(edit)).toBe('TRACKING_LOCKED');
    });

    it('never lets a tracking change and the first stock both succeed', async () => {
      for (let round = 0; round < 6; round++) {
        const c = await company();
        const p = await c.product();
        await Promise.allSettled([
          post(c, p),
          products().update(c.actor, p.id, p.version, {
            ...c.productInput({ sku: p.sku, tracksBatches: false }),
            packaging: p.packaging.map((l) => ({ ...l })),
          }),
        ]);
        const now = await products().get(c.scope, p.id);
        const hasStock = await balances().existsForProduct(c.scope, p.id);
        if (hasStock) expect(now.tracksBatches).toBe(true);
        expect(now.stockStarted).toBe(hasStock);
      }
    });
  });

  describe('rule R3: location guards', () => {
    it('refuses to deactivate a location with stock, and stock at an inactive location', async () => {
      const c = await company();
      const p = await c.product();
      await post(c, p);
      const locations = db.get(LocationService);
      expect(await codeOf(locations.setStatus(c.actor, c.main.id, 'inactive'))).toBe(
        'LOCATION_HAS_STOCK',
      );
      await locations.setStatus(c.actor, c.north.id, 'inactive');
      expect(await codeOf(post(c, p, { locationId: c.north.id }))).toBe('LOCATION_INACTIVE');
      await locations.setStatus(c.actor, c.north.id, 'active');
      expect((await post(c, p, { locationId: c.north.id })).number).toBe('ADJ-NORTH-000001');
    });

    it('never lets a deactivation and stock arriving at the location both succeed', async () => {
      for (let round = 0; round < 6; round++) {
        const c = await company();
        const p = await c.product();
        await Promise.allSettled([
          post(c, p, { locationId: c.north.id }),
          db.get(LocationService).setStatus(c.actor, c.north.id, 'inactive'),
        ]);
        const north = await db.get(LocationService).get(c.actor.tenant, c.north.id);
        const stock = await stockAt(c, c.north.id, p.id);
        expect(north.status === 'inactive' && stock > 0).toBe(false);
      }
    });

    it('never lets a deactivation and stock leaving the location both succeed', async () => {
      for (let round = 0; round < 4; round++) {
        const c = await company();
        const p = await c.product({ tracksBatches: false });
        await post(c, p, {}, { batchNumber: null, expiryDate: null, quantity: 1 });
        const take = () =>
          db.get(TransactionRunner).run(() =>
            db
              .get(InventoryLedger)
              .apply(c.actor, 'opening', { type: 'test', id: id(), number: 'T-1' }, [
                {
                  locationId: c.main.id,
                  productId: p.id,
                  batchId: null,
                  expiryDate: null,
                  delta: { available: -100 },
                  entered: {
                    packagingId: box(p).id,
                    unitId: box(p).unitId,
                    factor: 100,
                    quantity: -1,
                  },
                  cost: null,
                },
              ]),
          );
        await Promise.allSettled([
          take(),
          db.get(LocationService).setStatus(c.actor, c.main.id, 'inactive'),
        ]);
        const main = await db.get(LocationService).get(c.actor.tenant, c.main.id);
        const stock = await stockAt(c, c.main.id, p.id);
        // Either the stock left and the location may close, or it stayed and the location is open.
        expect(main.status === 'inactive' && stock > 0).toBe(false);
      }
    });

    it('the ledger itself refuses inactive locations, for every later caller', async () => {
      const c = await company();
      const p = await c.product({ tracksBatches: false });
      await db.get(LocationService).setStatus(c.actor, c.north.id, 'inactive');
      const write = db.get(TransactionRunner).run(() =>
        db.get(InventoryLedger).apply(c.actor, 'opening', { type: 'test', id: id(), number: 'T' }, [
          {
            locationId: c.north.id,
            productId: p.id,
            batchId: null,
            expiryDate: null,
            delta: { available: 1 },
            entered: {
              packagingId: p.packaging[0]!.id,
              unitId: p.packaging[0]!.unitId,
              factor: 1,
              quantity: 1,
            },
            cost: null,
          },
        ]),
      );
      expect(await codeOf(write)).toBe('LOCATION_INACTIVE');
      expect(await stockAt(c, c.north.id, p.id)).toBe(0);
    });

    it('only posts where the actor may adjust stock', async () => {
      const c = await company();
      const p = await c.product();
      const local = actorOf(
        c.scope,
        ['catalog.read'],
        new Map([[c.north.id, new Set(['inventory.read', 'inventory.adjust'])]]),
      );
      expect(
        await codeOf(
          opening().post(local, {
            locationId: c.main.id,
            note: '',
            currency: null,
            clientRequestId: null,
            lines: [
              {
                productId: p.id,
                packagingId: box(p).id,
                quantity: 1,
                batchNumber: 'X',
                expiryDate: '2027-01-31',
              },
            ],
          }),
        ),
      ).toBe('NOT_FOUND');
      const posted = await opening().post(local, {
        locationId: c.north.id,
        note: '',
        currency: null,
        clientRequestId: null,
        lines: [
          {
            productId: p.id,
            packagingId: box(p).id,
            quantity: 1,
            batchNumber: 'X',
            expiryDate: '2027-01-31',
          },
        ],
      });
      const page = await opening().page(
        local.tenant,
        { page: 1, limit: 10, sortBy: 'postedAt', sortOrder: 'desc' },
        {},
      );
      expect(page.items.map((d) => d.id)).toEqual([posted.id]);
      expect(await codeOf(opening().get(local.tenant, (await post(c, p)).id))).toBe('NOT_FOUND');
    });
  });

  describe('adjusting needs inventory.adjust at the location itself', () => {
    it('reading everywhere does not allow posting everywhere', async () => {
      const c = await company();
      const p = await c.product();
      const reader = actorOf(
        c.scope,
        ['catalog.read', 'inventory.read'],
        new Map([[c.north.id, new Set(['inventory.adjust'])]]),
      );
      const at = (locationId: string) =>
        opening().post(reader, {
          locationId,
          note: '',
          currency: null,
          clientRequestId: null,
          lines: [
            {
              productId: p.id,
              packagingId: box(p).id,
              quantity: 1,
              batchNumber: 'R',
              expiryDate: '2027-01-31',
            },
          ],
        });
      expect(await codeOf(at(c.main.id))).toBe('NOT_FOUND');
      expect(await codeOf(at(c.north.id))).toBeNull();
    });
  });

  describe('rule R5: packaging used by stock is locked', () => {
    it('locks the level and the base unit with the first movement', async () => {
      const c = await company();
      const p = await c.product();
      await post(c, p);
      const after = await products().get(c.scope, p.id);
      expect(box(after).locked).toBe(true);
      const change = (factor: number) =>
        products().update(c.actor, p.id, after.version, {
          ...c.productInput({ sku: p.sku }),
          packaging: after.packaging.map((l) => ({ ...l, ...(l.factor === 100 && { factor }) })),
        });
      expect(await codeOf(change(50))).toBe('PACKAGING_LOCKED');
      expect(
        await codeOf(
          products().update(c.actor, p.id, after.version, {
            ...c.productInput({ sku: p.sku, baseUnitId: c.unit('CAP') }),
            packaging: after.packaging.map((l) => ({
              ...l,
              ...(l.factor === 1 && { unitId: c.unit('CAP') }),
            })),
          }),
        ),
      ).toBe('PACKAGING_LOCKED');
    });

    it('never lets a factor change and stock counted in that level both succeed', async () => {
      for (let round = 0; round < 6; round++) {
        const c = await company();
        const p = await c.product();
        await Promise.allSettled([
          post(c, p),
          products().update(c.actor, p.id, p.version, {
            ...c.productInput({ sku: p.sku }),
            packaging: p.packaging.map((l) => ({ ...l, ...(l.factor === 100 && { factor: 50 }) })),
          }),
        ]);
        const now = await products().get(c.scope, p.id);
        const movements = await db.get(MovementRepository).listForProduct(c.scope, p.id);
        for (const movement of movements) {
          const level = now.packaging.find((l) => l.id === movement.entered.packagingId)!;
          expect(level.factor).toBe(movement.entered.factor);
          expect(level.locked).toBe(true);
        }
      }
    });
  });

  describe('the ledger', () => {
    it('never lets stock go below zero, also with many parallel removals', async () => {
      const c = await company();
      const p = await c.product({ tracksBatches: false });
      await post(
        c,
        p,
        {},
        { batchNumber: null, expiryDate: null, quantity: 5, packagingId: p.packaging[0]!.id },
      );
      const take = () =>
        db.get(TransactionRunner).run(() =>
          db
            .get(InventoryLedger)
            .apply(c.actor, 'opening', { type: 'test', id: id(), number: 'T' }, [
              {
                locationId: c.main.id,
                productId: p.id,
                batchId: null,
                expiryDate: null,
                delta: { available: -1 },
                entered: {
                  packagingId: p.packaging[0]!.id,
                  unitId: p.packaging[0]!.unitId,
                  factor: 1,
                  quantity: -1,
                },
                cost: null,
              },
            ]),
        );
      const results = await Promise.allSettled(Array.from({ length: 12 }, take));
      expect(fulfilled(results)).toBe(5);
      for (const r of results.filter((x) => x.status === 'rejected')) {
        expect((r.reason as DomainError).code).toBe('INSUFFICIENT_STOCK');
      }
      expect(await stockAt(c, c.main.id, p.id)).toBe(0);
    });

    it('keeps every balance equal to the sum of its movements', async () => {
      const c = await company();
      const p = await c.product();
      await Promise.all([
        post(c, p),
        post(c, p, {}, { batchNumber: 'L-2' }),
        post(c, p, { locationId: c.north.id }),
      ]);
      const movements = await db.get(MovementRepository).listForProduct(c.scope, p.id);
      for (const balance of await balances().listForProduct(c.scope, p.id)) {
        const own = movements.filter(
          (m) => m.locationId === balance.locationId && m.batchId === balance.batchId,
        );
        const sum = own.reduce((s, m) => s + m.delta.available, 0);
        expect(sum).toBe(balance.available);
        expect(own.at(-1)!.after.available).toBe(balance.available);
      }
    });

    it('is protected by the database against negative buckets and edits of movements', async () => {
      const c = await company();
      const p = await c.product({ tracksBatches: false });
      await post(c, p, {}, { batchNumber: null, expiryDate: null });
      const rows = db.connection.collection('stock_balances');
      await expect(
        rows.updateOne({ productId: new Types.ObjectId(p.id) }, { $set: { available: -1 } }),
      ).rejects.toThrow(/validation/i);
      await expect(
        db.connection
          .model('StockMovement')
          .updateMany(
            { tenantId: new Types.ObjectId(c.scope.tenantId) },
            { $set: { kind: 'opening' } },
          )
          .exec(),
      ).rejects.toThrow('append-only');
    });
  });

  describe('isolation', () => {
    it('never uses or shows another company’s products, batches or documents', async () => {
      const a = await company();
      const b = await company();
      const p = await a.product();
      const document = await post(a, p);
      const foreign = opening().post(b.actor, {
        locationId: b.main.id,
        note: '',
        currency: null,
        clientRequestId: null,
        lines: [
          {
            productId: p.id,
            packagingId: box(p).id,
            quantity: 1,
            batchNumber: 'L',
            expiryDate: '2027-01-31',
          },
        ],
      });
      expect(await codeOf(foreign)).toBe('OPENING_STOCK_INVALID');
      expect(await codeOf(opening().get(b.actor.tenant, document.id))).toBe('NOT_FOUND');
      expect(await db.get(BatchService).list(b.scope, { productId: p.id })).toEqual([]);
      expect(await balances().listForProduct(b.scope, p.id)).toEqual([]);
      expect(await codeOf(post(b, p, { locationId: a.main.id }))).toBe('NOT_FOUND');
    });

    it.each(['Batch', 'StockBalance', 'StockMovement', 'StockLocationGuard', 'StockAdjustment'])(
      'the schema guard refuses unscoped queries on %s',
      async (model) => {
        await expect(db.connection.model(model).find({}).exec()).rejects.toThrow(
          'Tenant isolation',
        );
      },
    );
  });

  describe('migration 0007', () => {
    it('grants inventory permissions to starting roles only and can run again', async () => {
      const roles = db.connection.collection('roles');
      const tenantId = new Types.ObjectId();
      const role = (key: string) => ({
        _id: new Types.ObjectId(),
        tenantId,
        key,
        name: key,
        permissions: ['tenant.read'],
      });
      await roles.insertMany([
        role('branch-manager'),
        role('cashier'),
        role('pharmacist'),
        role('marketing-manager'),
        role('my-role'),
      ]);
      const productBefore = {
        _id: new Types.ObjectId(),
        tenantId,
        name: 'Old',
        sku: 'OLD',
        skuKey: 'OLD',
        status: 'active',
        version: 1,
      };
      await db.connection.collection('products').insertOne(productBefore);
      await phase3c.up(db.connection);
      await phase3c.up(db.connection);
      const perms = async (key: string) =>
        (await roles.findOne({ tenantId, key }))!.permissions as string[];
      expect(await perms('branch-manager')).toEqual([
        'tenant.read',
        'inventory.read',
        'inventory.adjust',
      ]);
      expect(await perms('cashier')).toEqual(['tenant.read', 'inventory.read']);
      expect(await perms('pharmacist')).toEqual(['tenant.read', 'inventory.read']);
      expect(await perms('marketing-manager')).toEqual(['tenant.read']);
      expect(await perms('my-role')).toEqual(['tenant.read']);
      expect(
        await db.connection.collection('products').findOne({ _id: productBefore._id }),
      ).toEqual(productBefore);
      const [info] = await db.connection.db!.listCollections({ name: 'stock_balances' }).toArray();
      expect(JSON.stringify((info as { options?: unknown }).options)).toContain('minimum');
    });

    it('reads old products as tracking batches without stock', async () => {
      const c = await company();
      const p = await c.product();
      await db.connection
        .collection('products')
        .updateOne(
          { _id: new Types.ObjectId(p.id) },
          { $unset: { tracksBatches: 1, stockStarted: 1 } },
        );
      const read = await products().get(c.scope, p.id);
      expect([read.tracksBatches, read.stockStarted]).toEqual([true, false]);
    });
  });
});
