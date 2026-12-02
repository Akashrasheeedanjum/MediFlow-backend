import { UserRepository } from '../../src/modules/identity/domain/repositories/user.repository';
import { AccessCatalogService } from '../../src/modules/tenancy/application/access-catalog.service';
import { createApiContext, createTenant, type ApiContext, type Client } from '../utils/api-context';

const errorOf = (reply: { status: number; body: { error?: { code: string } } }) => [
  reply.status,
  reply.body.error?.code,
];

describe('inventory: opening stock and batches', () => {
  let api: ApiContext;
  let owner: Client;
  let other: Client;
  let cashier: Client;
  let manager: Client;
  let stock: Client;
  let platform: Client;
  let main: string;
  let north: string;
  let product: {
    id: string;
    sku: string;
    version: number;
    packaging: { id: string; factor: number }[];
  };
  let n = 0;

  const boxId = () => product.packaging.find((l) => l.factor === 100)!.id;
  const body = (locationId: string, line: Record<string, unknown> = {}, extra = {}) => ({
    locationId,
    lines: [
      {
        productId: product.id,
        packagingId: boxId(),
        quantity: 2,
        batchNumber: `L-${++n}`,
        expiryDate: '2027-03-31',
        ...line,
      },
    ],
    ...extra,
  });
  const post = (client: Client, locationId: string, line = {}, extra = {}) =>
    client.post('/tenant/inventory/opening-stock', body(locationId, line, extra));

  beforeAll(async () => {
    api = await createApiContext();
    owner = await api.user('stock-owner@example.test');
    other = await api.user('stock-other@example.test');
    await createTenant(owner, 'stock-a');
    await createTenant(other, 'stock-b');
    await owner.put('/tenant/settings', {
      currency: 'PKR',
      timeZone: 'UTC',
      pricesIncludeTax: false,
      taxRounding: 'line',
    });
    const location = async (code: string) =>
      (await owner.post('/tenant/locations', { type: 'branch', code, name: code })).body.data.id;
    main = await location('MAIN');
    north = await location('NORTH');
    const units = (await owner.get('/tenant/units')).body.data as { id: string; code: string }[];
    const unit = (code: string) => units.find((u) => u.code === code)!.id;
    const category = (await owner.post('/tenant/categories', { name: 'Med', parentId: null })).body
      .data.id;
    product = (
      await owner.post('/tenant/products', {
        name: 'Panadol',
        sku: 'PAN-1',
        categoryId: category,
        brandId: null,
        dosageForm: null,
        baseUnitId: unit('TAB'),
        taxClassId: null,
        currency: 'PKR',
        status: 'active',
        packaging: [
          {
            unitId: unit('TAB'),
            factor: 1,
            sellable: true,
            purchasable: false,
            price: 5,
            barcode: null,
            status: 'active',
          },
          {
            unitId: unit('BOX'),
            factor: 100,
            sellable: true,
            purchasable: true,
            price: 450,
            barcode: null,
            status: 'active',
          },
        ],
      })
    ).body.data;
    cashier = await api.join(owner, 'stock-cashier@example.test', 'cashier', main);
    manager = await api.join(owner, 'stock-bm@example.test', 'branch-manager', north);
    stock = await api.join(owner, 'stock-im@example.test', 'inventory-manager');
    const users = api.app.get<UserRepository>(UserRepository, { strict: false });
    platform = await api.user('stock-root@example.test');
    const role = await api.app.get(AccessCatalogService).ensureSuperAdminRole();
    await users.addPlatformRole((await users.findByEmail('stock-root@example.test'))!.id, role.id);
  });
  afterAll(() => api.close());

  it('posts opening stock with a number and copies of the product', async () => {
    const reply = await post(owner, main);
    expect(reply.status).toBe(201);
    expect(reply.body.data).toMatchObject({
      number: 'ADJ-MAIN-000001',
      locationId: main,
      costsVisible: true,
      lines: [
        { sku: 'PAN-1', productName: 'Panadol', factor: 100, quantity: 2, baseQuantity: 200 },
      ],
    });
    const listed = await cashier.get('/tenant/inventory/opening-stock');
    expect(listed.body.data.map((d: { id: string }) => d.id)).toContain(reply.body.data.id);
  });

  it('reports every invalid line with its reason', async () => {
    const reply = await owner.post('/tenant/inventory/opening-stock', {
      locationId: main,
      lines: [
        { productId: product.id, packagingId: boxId(), quantity: 1, expiryDate: '2027-01-31' },
        {
          productId: product.id,
          packagingId: boxId(),
          quantity: 1,
          batchNumber: 'X',
          expiryDate: '2027-02-30',
        },
      ],
    });
    expect(errorOf(reply)).toEqual([400, 'OPENING_STOCK_INVALID']);
    expect(reply.body.error.details).toEqual([
      { line: 0, code: 'BATCH_NUMBER_REQUIRED' },
      { line: 1, code: 'EXPIRY_REQUIRED' },
    ]);
    const fraction = await post(owner, main, { quantity: 1.5 });
    expect(errorOf(fraction)).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('lists batches of a product, earliest expiry first', async () => {
    await post(owner, main, { batchNumber: 'LATE', expiryDate: '2029-01-31' });
    await post(owner, main, { batchNumber: 'EARLY', expiryDate: '2026-12-31' });
    const batches = (await cashier.get(`/tenant/batches?productId=${product.id}`)).body.data;
    const dates = batches.map((b: { expiryDate: string }) => b.expiryDate);
    expect(dates).toEqual([...dates].sort());
    expect(batches[0].batchNumber).toBe('EARLY');
    expect(
      errorOf(await post(owner, main, { batchNumber: 'early', expiryDate: '2027-01-31' })),
    ).toEqual([409, 'BATCH_EXPIRY_MISMATCH']);
  });

  describe('access', () => {
    it('a cashier reads but cannot post', async () => {
      expect((await cashier.get('/tenant/inventory/opening-stock')).status).toBe(200);
      expect((await post(cashier, main)).status).toBe(403);
    });

    it('a branch manager posts only at the own branch, and sees only its documents', async () => {
      expect((await post(manager, north)).status).toBe(201);
      expect(errorOf(await post(manager, main))).toEqual([404, 'NOT_FOUND']);
      const listed = (await manager.get('/tenant/inventory/opening-stock?limit=100')).body.data;
      expect(listed.every((d: { locationId: string }) => d.locationId === north)).toBe(true);
      const mainDoc = (await post(owner, main)).body.data.id;
      expect((await manager.get(`/tenant/inventory/opening-stock/${mainDoc}`)).status).toBe(404);
    });

    it('an inventory manager posts anywhere', async () => {
      expect((await post(stock, main)).status).toBe(201);
      expect((await post(stock, north)).status).toBe(201);
    });

    it('a role without inventory permissions reaches nothing', async () => {
      await owner.post('/tenant/roles', {
        key: 'no-stock',
        name: 'No stock',
        permissions: ['tenant.read'],
      });
      const outsider = await api.join(owner, 'stock-none@example.test', 'no-stock');
      expect((await outsider.get('/tenant/inventory/opening-stock')).status).toBe(403);
      expect((await outsider.get('/tenant/batches')).status).toBe(403);
      expect((await post(outsider, main)).status).toBe(403);
    });

    it('the platform admin and another company reach nothing', async () => {
      const doc = (await post(owner, main)).body.data.id;
      expect([401, 403]).toContain((await platform.get('/tenant/inventory/opening-stock')).status);
      expect([401, 403]).toContain((await platform.get('/tenant/batches')).status);
      expect([401, 403]).toContain((await post(platform, main)).status);
      expect((await other.get(`/tenant/inventory/opening-stock/${doc}`)).status).toBe(404);
      expect((await other.get('/tenant/inventory/opening-stock')).body.data).toEqual([]);
      expect((await other.get(`/tenant/batches?productId=${product.id}`)).body.data).toEqual([]);
      expect(errorOf(await post(other, main))).toEqual([404, 'NOT_FOUND']);
    });
  });

  describe('costs', () => {
    it('are refused without the permission and hidden from those who may not see them', async () => {
      expect(errorOf(await post(manager, north, { cost: 30_000 }, { currency: 'PKR' }))).toEqual([
        201,
        undefined,
      ]);
      const pharmacist = await api.join(owner, 'stock-ph@example.test', 'pharmacist', main);
      await owner.post('/tenant/roles', {
        key: 'clerk',
        name: 'Clerk',
        permissions: ['tenant.read', 'catalog.read', 'inventory.read', 'inventory.adjust'],
      });
      const clerk = await api.join(owner, 'stock-clerk@example.test', 'clerk');
      expect(errorOf(await post(clerk, main, { cost: 1 }, { currency: 'PKR' }))).toEqual([
        403,
        'COSTS_FORBIDDEN',
      ]);
      const doc = (await post(owner, main, { cost: 30_000 }, { currency: 'PKR' })).body.data.id;
      for (const client of [pharmacist, cashier, clerk]) {
        const reply = await client.get(`/tenant/inventory/opening-stock/${doc}`);
        expect(reply.body.data.costsVisible).toBe(false);
        expect(JSON.stringify(reply.body)).not.toContain('"cost"');
        const batches = await client.get(`/tenant/batches?productId=${product.id}`);
        expect(JSON.stringify(batches.body)).not.toContain('"cost"');
      }
      const seen = await owner.get(`/tenant/inventory/opening-stock/${doc}`);
      expect(seen.body.data.lines[0].cost).toEqual({ amount: 30_000, perQuantity: 100 });
    });
  });

  describe('rules over HTTP', () => {
    it('R3: a location with stock cannot be deactivated', async () => {
      const reply = await owner.put(`/tenant/locations/${main}/status`, { status: 'inactive' });
      expect(errorOf(reply)).toEqual([409, 'LOCATION_HAS_STOCK']);
    });

    it('R2 and R5: batch tracking and used levels are fixed', async () => {
      const current = (await owner.get(`/tenant/products/${product.id}`)).body.data;
      expect(current.stockStarted).toBe(true);
      expect(current.packaging.find((l: { factor: number }) => l.factor === 100).locked).toBe(true);
      const edit = {
        name: current.name,
        sku: current.sku,
        categoryId: current.categoryId,
        brandId: null,
        dosageForm: null,
        baseUnitId: current.baseUnitId,
        taxClassId: null,
        currency: 'PKR',
        expectedVersion: current.version,
        packaging: current.packaging.map((level: Record<string, unknown>) => {
          const copy = { ...level };
          delete copy.locked;
          return copy;
        }),
      };
      const tracking = await owner.put(`/tenant/products/${product.id}`, {
        ...edit,
        tracksBatches: false,
      });
      expect(errorOf(tracking)).toEqual([409, 'TRACKING_LOCKED']);
      const factor = await owner.put(`/tenant/products/${product.id}`, {
        ...edit,
        packaging: edit.packaging.map((l: { factor: number }) =>
          l.factor === 100 ? { ...l, factor: 50 } : l,
        ),
      });
      expect(errorOf(factor)).toEqual([400, 'PACKAGING_LOCKED']);
    });

    it('a repeated request returns the first document', async () => {
      const request = { clientRequestId: 'opening-request-0001' };
      const first = await post(owner, north, {}, request);
      const second = await post(owner, north, {}, request);
      expect(second.body.data.id).toBe(first.body.data.id);
    });
  });
});
