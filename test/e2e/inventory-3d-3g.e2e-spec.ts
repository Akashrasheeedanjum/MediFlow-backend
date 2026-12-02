import { UserRepository } from '../../src/modules/identity/domain/repositories/user.repository';
import { AccessCatalogService } from '../../src/modules/tenancy/application/access-catalog.service';
import { createApiContext, createTenant, type ApiContext, type Client } from '../utils/api-context';

/** The raw body of a non-JSON reply. */
const textOf = (reply: object) => (reply as { text: string }).text;

const errorOf = (reply: { status: number; body: { error?: { code: string } } }) => [
  reply.status,
  reply.body.error?.code,
];

describe('inventory: stock views, adjustments, transfers and reports over HTTP', () => {
  let api: ApiContext;
  let owner: Client;
  let other: Client;
  let cashier: Client;
  let manager: Client;
  let platform: Client;
  let main: string;
  let north: string;
  let product: { id: string; packaging: { id: string; factor: number }[] };
  let batchId: string;

  const box = () => product.packaging.find((l) => l.factor === 100)!.id;
  const tab = () => product.packaging.find((l) => l.factor === 1)!.id;

  beforeAll(async () => {
    api = await createApiContext();
    owner = await api.user('views-owner@example.test');
    other = await api.user('views-other@example.test');
    await createTenant(owner, 'views-a');
    await createTenant(other, 'views-b');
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
        // A name a spreadsheet would run as a formula.
        name: '=1+1 Panadol',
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
    const opening = await owner.post('/tenant/inventory/opening-stock', {
      locationId: main,
      currency: 'PKR',
      lines: [
        {
          productId: product.id,
          packagingId: box(),
          quantity: 3,
          batchNumber: 'L-1',
          expiryDate: '2030-01-31',
          cost: 30_000,
        },
      ],
    });
    batchId = opening.body.data.lines[0].batchId;
    cashier = await api.join(owner, 'views-cashier@example.test', 'cashier', main);
    manager = await api.join(owner, 'views-bm@example.test', 'branch-manager', north);
    const users = api.app.get<UserRepository>(UserRepository, { strict: false });
    platform = await api.user('views-root@example.test');
    const role = await api.app.get(AccessCatalogService).ensureSuperAdminRole();
    await users.addPlatformRole((await users.findByEmail('views-root@example.test'))!.id, role.id);
  });
  afterAll(() => api.close());

  it('shows stock at permitted locations, with values only for cost readers', async () => {
    const full = await owner.get('/tenant/inventory/stock');
    expect(full.status).toBe(200);
    expect(full.body.data[0]).toMatchObject({ available: 300, value: 90_000 });
    expect((await owner.get('/tenant/inventory/overview')).body.data.totalValue).toBe(90_000);

    const seen = await cashier.get('/tenant/inventory/stock');
    expect(seen.body.data).toHaveLength(1);
    expect(seen.body.data[0]).not.toHaveProperty('value');
    expect(seen.body.data[0]).not.toHaveProperty('unitCost');
    expect((await cashier.get('/tenant/inventory/overview')).body.data).not.toHaveProperty(
      'totalValue',
    );
    // The branch manager of NORTH reads nothing at MAIN.
    expect((await manager.get('/tenant/inventory/stock')).body.data).toHaveLength(0);
    expect((await other.get('/tenant/inventory/stock')).body.data).toHaveLength(0);
    expect((await platform.get('/tenant/inventory/stock')).status).toBe(403);
    const detail = await owner.get(`/tenant/inventory/products/${product.id}/stock`);
    expect(detail.body.data.locations[0]).toMatchObject({ locationId: main, available: 300 });
    expect(detail.body.data.movements).toHaveLength(1);
  });

  it('posts adjustments only where inventory.adjust is held', async () => {
    const line = { direction: 'decrease', productId: product.id, packagingId: tab(), quantity: 5 };
    const body = { locationId: main, reason: 'damaged', lines: [{ ...line, batchId }] };
    expect(errorOf(await cashier.post('/tenant/inventory/adjustments', body))).toEqual([
      403,
      'PERMISSION_DENIED',
    ]);
    expect(errorOf(await manager.post('/tenant/inventory/adjustments', body))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    const posted = await owner.post('/tenant/inventory/adjustments', {
      ...body,
      clientRequestId: 'adjust-request-1',
    });
    expect(posted.status).toBe(201);
    expect(posted.body.data).toMatchObject({ number: 'ADJ-MAIN-000002', reason: 'damaged' });
    const again = await owner.post('/tenant/inventory/adjustments', {
      ...body,
      clientRequestId: 'adjust-request-1',
    });
    expect(again.body.data.id).toBe(posted.body.data.id);
    const tooMuch = { ...body, lines: [{ ...line, batchId, quantity: 1000 }] };
    expect(errorOf(await owner.post('/tenant/inventory/adjustments', tooMuch))).toEqual([
      409,
      'INSUFFICIENT_STOCK',
    ]);
    const list = await cashier.get('/tenant/inventory/adjustments');
    expect(list.body.data[0]).toMatchObject({ number: 'ADJ-MAIN-000002' });
    expect(list.body.data[0].lines[0]).not.toHaveProperty('cost');
  });

  it('runs a transfer from MAIN to NORTH: dispatch at the source, receipt at the destination', async () => {
    const created = await owner.post('/tenant/inventory/transfers', {
      sourceLocationId: main,
      destinationLocationId: north,
      lines: [{ productId: product.id, packagingId: box(), quantity: 1, batchId }],
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    expect(errorOf(await manager.post(`/tenant/inventory/transfers/${id}/dispatch`))).toEqual([
      403,
      'TRANSFER_FORBIDDEN',
    ]);
    const sent = await owner.post(`/tenant/inventory/transfers/${id}/dispatch`);
    expect(sent.body.data.status).toBe('dispatched');
    const lineId = sent.body.data.lines[0].id as string;
    const receipt = { clientRequestId: 'receipt-0001', lines: [{ lineId, quantity: 40 }] };
    const part = await manager.post(`/tenant/inventory/transfers/${id}/receive`, receipt);
    expect(part.body.data).toMatchObject({ status: 'partially_received' });
    const repeat = await manager.post(`/tenant/inventory/transfers/${id}/receive`, receipt);
    expect(repeat.body.data.lines[0]).toMatchObject({ received: 40, inTransit: 60 });
    expect(
      errorOf(
        await manager.post(`/tenant/inventory/transfers/${id}/receive`, {
          lines: [{ lineId, quantity: 61 }],
        }),
      ),
    ).toEqual([400, 'RECEIPT_INVALID']);
    // Stock in transit is held at the destination (rule R3).
    expect(
      errorOf(await owner.put(`/tenant/locations/${north}/status`, { status: 'inactive' })),
    ).toEqual([409, 'LOCATION_HAS_STOCK']);
    expect((await other.get(`/tenant/inventory/transfers/${id}`)).status).toBe(404);
    const movements = await owner.get('/tenant/inventory/movements?kind=transfer-receive');
    expect(movements.body.data[0]).toMatchObject({
      delta: { available: 40, inTransit: -40 },
      before: { available: 0, inTransit: 100 },
    });
  });

  it('exports CSV with the same permissions, without costs for others, formulas defused', async () => {
    const reply = await owner.get('/tenant/inventory/reports/stock-by-product/export');
    expect(reply.status).toBe(200);
    expect(reply.headers['content-type']).toContain('text/csv');
    expect(reply.headers['content-disposition']).toContain('stock-by-product-');
    expect(textOf(reply)).toContain('Stock value (minor units)');
    expect(textOf(reply)).toContain(`"'=1+1 Panadol"`);
    expect(textOf(reply)).not.toContain(`,"=1+1`);

    const limited = await cashier.get('/tenant/inventory/reports/stock-by-product/export');
    expect(limited.status).toBe(200);
    expect(textOf(limited)).not.toContain('Stock value');
    const json = await cashier.get('/tenant/inventory/reports/stock-by-product');
    expect(json.body.data.columns.map((c: { key: string }) => c.key)).not.toContain('value');
    expect((await platform.get('/tenant/inventory/reports/expiry/export')).status).toBe(403);
    expect((await owner.get('/tenant/inventory/reports/nope/export')).status).toBe(400);
  });
});
