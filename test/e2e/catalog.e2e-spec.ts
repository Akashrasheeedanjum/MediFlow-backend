import { UserRepository } from '../../src/modules/identity/domain/repositories/user.repository';
import { AccessCatalogService } from '../../src/modules/tenancy/application/access-catalog.service';
import { createApiContext, createTenant, type ApiContext, type Client } from '../utils/api-context';

interface Unit {
  id: string;
  code: string;
  name: string;
  status: string;
}
interface Level {
  id: string;
  unitId: string;
  factor: number;
  price: number | null;
  cost?: number | null;
  barcode: string | null;
}
interface Product {
  id: string;
  name: string;
  sku: string;
  status: string;
  version: number;
  currency: string | null;
  costsVisible: boolean;
  packaging: Level[];
}

/** A copy without some keys, as a client that never knew them would send it. */
function omit<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

const errorOf = (reply: { status: number; body: { error?: { code: string } } }) => [
  reply.status,
  reply.body.error?.code,
];

describe('catalog', () => {
  let api: ApiContext;
  let owner: Client;
  let other: Client;
  let admin: Client;
  let cashier: Client;
  let branchPharmacist: Client;
  let companyPharmacist: Client;
  let manager: Client;
  let accountant: Client;
  let marketing: Client;
  let platform: Client;
  let units: Unit[];
  let categoryId: string;
  let branch: string;
  let n = 0;

  const unit = (code: string) => units.find((u) => u.code === code)!.id;
  const product = (extra: Record<string, unknown> = {}) => ({
    name: `Paracetamol ${++n}`,
    sku: `PAR-${++n}`,
    genericName: 'Paracetamol',
    brandId: null,
    categoryId,
    dosageForm: 'tablet',
    strength: '500 mg',
    baseUnitId: unit('TAB'),
    taxClassId: null,
    packaging: [
      {
        unitId: unit('TAB'),
        factor: 1,
        sellable: true,
        purchasable: false,
        price: 500,
        barcode: null as string | null,
        status: 'active',
      },
      {
        unitId: unit('STRIP'),
        factor: 10,
        sellable: true,
        purchasable: true,
        price: 4_800,
        cost: 3_000,
        barcode: null as string | null,
        status: 'active',
      },
    ],
    currency: 'PKR',
    status: 'active',
    ...extra,
  });
  const create = (client: Client, extra: Record<string, unknown> = {}) =>
    client.post<Product>('/tenant/products', product(extra));
  /** The body of an edit: the product as returned, with its level ids. */
  const editOf = (p: Product, extra: Record<string, unknown> = {}) => {
    const body = omit(product({ sku: p.sku, name: p.name }), 'status');
    return {
      ...body,
      packaging: body.packaging.map((level, i) => ({ ...level, id: p.packaging[i]!.id })),
      expectedVersion: p.version,
      ...extra,
    };
  };

  beforeAll(async () => {
    api = await createApiContext();
    owner = await api.user('catalog-owner@example.test');
    other = await api.user('catalog-other@example.test');
    await createTenant(owner, 'catalog-a');
    await createTenant(other, 'catalog-b');
    await owner.put('/tenant/settings', {
      currency: 'PKR',
      timeZone: 'UTC',
      pricesIncludeTax: false,
      taxRounding: 'line',
    });
    branch = (await owner.post('/tenant/locations', { type: 'branch', code: 'MAIN', name: 'Main' }))
      .body.data.id;
    units = (await owner.get<Unit[]>('/tenant/units')).body.data;
    categoryId = (await owner.post('/tenant/categories', { name: 'Medicines', parentId: null }))
      .body.data.id;
    admin = await api.join(owner, 'catalog-admin@example.test', 'company-admin');
    cashier = await api.join(owner, 'catalog-cashier@example.test', 'cashier', branch);
    branchPharmacist = await api.join(owner, 'catalog-ph1@example.test', 'pharmacist', branch);
    companyPharmacist = await api.join(owner, 'catalog-ph2@example.test', 'pharmacist');
    manager = await api.join(owner, 'catalog-bm@example.test', 'branch-manager', branch);
    accountant = await api.join(owner, 'catalog-acc@example.test', 'accountant');
    marketing = await api.join(owner, 'catalog-mkt@example.test', 'marketing-manager', branch);

    const users = api.app.get<UserRepository>(UserRepository, { strict: false });
    platform = await api.user('catalog-root@example.test');
    const role = await api.app.get(AccessCatalogService).ensureSuperAdminRole();
    await users.addPlatformRole(
      (await users.findByEmail('catalog-root@example.test'))!.id,
      role.id,
    );
  });
  afterAll(() => api.close());

  describe('units', () => {
    it('every new company starts with the starter units', async () => {
      expect(units.map((u) => u.code).sort()).toEqual([
        'AMP',
        'BOX',
        'BTL',
        'CAP',
        'PACK',
        'PC',
        'SACHET',
        'STRIP',
        'TAB',
        'TUBE',
        'VIAL',
      ]);
      expect((await other.get<Unit[]>('/tenant/units')).body.data).toHaveLength(11);
    });

    it('creates, renames and deactivates; the code is fixed and unique', async () => {
      const created = await owner.post<Unit>('/tenant/units', { code: 'DROP', name: 'Drop' });
      expect(created.status).toBe(201);
      expect(errorOf(await owner.post('/tenant/units', { code: 'DROP', name: 'x' }))).toEqual([
        409,
        'UNIT_CODE_TAKEN',
      ]);
      expect(errorOf(await owner.post('/tenant/units', { code: 'drop', name: 'x' }))).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);
      const id = created.body.data.id;
      expect(errorOf(await owner.put(`/tenant/units/${id}`, { name: 'Drops', code: 'X' }))).toEqual(
        [400, 'VALIDATION_FAILED'],
      );
      expect(
        (await owner.put<Unit>(`/tenant/units/${id}`, { name: 'Drops' })).body.data,
      ).toMatchObject({ code: 'DROP', name: 'Drops' });
      const off = await owner.put<Unit>(`/tenant/units/${id}/status`, { status: 'inactive' });
      expect(off.body.data.status).toBe('inactive');
      const active = (await cashier.get<Unit[]>('/tenant/units?status=active')).body.data;
      expect(active.map((u) => u.id)).not.toContain(id);
    });

    it('refuses deactivating a unit that an active product uses', async () => {
      await create(owner);
      const reply = await owner.put(`/tenant/units/${unit('STRIP')}/status`, {
        status: 'inactive',
      });
      expect(errorOf(reply)).toEqual([409, 'UNIT_IN_USE']);
    });
  });

  describe('categories and brands', () => {
    it('builds a three-level tree and refuses a fourth level and cycles', async () => {
      const post = (name: string, parentId: string | null) =>
        owner.post('/tenant/categories', { name, parentId });
      const top = (await post('OTC', null)).body.data;
      const mid = (await post('Pain', top.id)).body.data;
      const low = (await post('Tablets', mid.id)).body.data;
      expect(low).toMatchObject({ depth: 3, ancestorIds: [top.id, mid.id] });
      expect(errorOf(await post('Fourth', low.id))).toEqual([400, 'CATEGORY_DEPTH']);
      const cycle = await owner.put(`/tenant/categories/${top.id}`, {
        name: 'OTC',
        parentId: low.id,
      });
      expect(errorOf(cycle)).toEqual([400, 'CATEGORY_CYCLE']);
      expect(errorOf(await post('pain', top.id))).toEqual([409, 'CATEGORY_NAME_TAKEN']);
      const off = await owner.put(`/tenant/categories/${top.id}/status`, { status: 'inactive' });
      expect(errorOf(off)).toEqual([409, 'CATEGORY_HAS_CHILDREN']);
    });

    it('keeps brand names unique ignoring case, and lists them by page', async () => {
      expect((await owner.post('/tenant/brands', { name: 'GSK' })).status).toBe(201);
      expect(errorOf(await owner.post('/tenant/brands', { name: ' gsk ' }))).toEqual([
        409,
        'BRAND_NAME_TAKEN',
      ]);
      const page = await cashier.get('/tenant/brands?q=gs&limit=5');
      expect(page.body.data.map((b: { name: string }) => b.name)).toEqual(['GSK']);
      expect(page.body.meta.pagination).toMatchObject({ page: 1, limit: 5, total: 1 });
    });
  });

  describe('products', () => {
    it('creates an active product with exact packaging and finds it by barcode', async () => {
      const body = product();
      body.packaging[1] = { ...body.packaging[1]!, barcode: '8961234567890' };
      const reply = await owner.post<Product>('/tenant/products', body);
      expect(reply.status).toBe(201);
      expect(reply.body.data).toMatchObject({ status: 'active', version: 1, currency: 'PKR' });
      expect(reply.body.data.packaging.map((l) => [l.factor, l.price])).toEqual([
        [1, 500],
        [10, 4_800],
      ]);
      const found = await cashier.get(`/tenant/products/lookup?code=8961234567890`);
      expect(found.body.data).toMatchObject({
        matchedBy: 'barcode',
        packagingId: reply.body.data.packaging[1]!.id,
      });
      expect((await cashier.get('/tenant/products/lookup?code=none')).status).toBe(404);
    });

    it('refuses duplicate SKUs ignoring case, and duplicate barcodes', async () => {
      const first = (await create(owner)).body.data;
      expect(errorOf(await create(owner, { sku: first.sku.toLowerCase() }))).toEqual([
        409,
        'SKU_TAKEN',
      ]);
      const body = product();
      body.packaging[0] = { ...body.packaging[0]!, barcode: '8961234567890' };
      const reply = await owner.post('/tenant/products', body);
      expect(errorOf(reply)).toEqual([409, 'BARCODE_TAKEN']);
      expect(reply.body.error.details).toEqual({ codes: ['8961234567890'] });
    });

    it('refuses fractional factors and amounts, and incomplete active products', async () => {
      const bad = product();
      bad.packaging[1] = { ...bad.packaging[1]!, factor: 2.5 };
      expect(errorOf(await owner.post('/tenant/products', bad))).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);
      const price = product();
      price.packaging[0] = { ...price.packaging[0]!, price: 1.5 };
      expect(errorOf(await owner.post('/tenant/products', price))).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);
      expect(errorOf(await create(owner, { categoryId: null }))).toEqual([
        400,
        'PRODUCT_INCOMPLETE',
      ]);
      const draft = await create(owner, { categoryId: null, status: 'draft' });
      expect(draft.body.data.status).toBe('draft');
    });

    it('needs the version the edit started from', async () => {
      const created = (await create(owner)).body.data;
      const first = await owner.put<Product>(
        `/tenant/products/${created.id}`,
        editOf(created, { name: 'New' }),
      );
      expect(first.body.data.version).toBe(2);
      const stale = await owner.put(
        `/tenant/products/${created.id}`,
        editOf(created, { name: 'Old' }),
      );
      expect(errorOf(stale)).toEqual([409, 'VERSION_CONFLICT']);
      const missing = { ...editOf(created) } as Record<string, unknown>;
      delete missing.expectedVersion;
      expect(errorOf(await owner.put(`/tenant/products/${created.id}`, missing))).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);
    });

    it('changes statuses one by one or in bulk, never back to draft', async () => {
      const a = (await create(owner)).body.data;
      const b = (await create(owner)).body.data;
      const off = await owner.put<Product[]>('/tenant/products/bulk-status', {
        ids: [a.id, b.id],
        status: 'inactive',
      });
      expect(off.body.data.map((p) => p.status)).toEqual(['inactive', 'inactive']);
      const draft = await owner.put(`/tenant/products/${a.id}/status`, { status: 'draft' });
      expect(errorOf(draft)).toEqual([400, 'INVALID_STATUS_TRANSITION']);
      const on = await owner.put<Product>(`/tenant/products/${a.id}/status`, { status: 'active' });
      expect(on.body.data.status).toBe('active');
    });

    it('lists, searches, filters and sorts', async () => {
      await create(owner, { name: 'Zyrtec 10 mg', genericName: 'Cetirizine', sku: 'ZYR-10' });
      await create(owner, { name: 'Amoxil 250 mg', genericName: 'Amoxicillin', sku: 'AMX-250' });
      const names = async (query: string) =>
        (await cashier.get<Product[]>(`/tenant/products?${query}`)).body.data.map(
          (p) => (p as unknown as { name: string }).name,
        );
      expect(await names('q=zyr')).toEqual(['Zyrtec 10 mg']);
      expect(await names('q=amoxi')).toEqual(['Amoxil 250 mg']);
      expect(await names('genericName=cetirizine')).toEqual(['Zyrtec 10 mg']);
      const sorted = await names('sortBy=sku&sortOrder=desc&limit=2');
      expect(sorted[0]).toBe('Zyrtec 10 mg');
      expect(await names('q=.*')).toEqual([]);
      expect((await cashier.get('/tenant/products?sortBy=cost')).status).toBe(400);
    });

    it('requires the currency, and then locks it', async () => {
      expect(errorOf(await create(owner, { currency: 'USD' }))).toEqual([409, 'CURRENCY_MISMATCH']);
      const settings = (await owner.get('/tenant/settings')).body.data;
      expect(settings.currencyLocked).toBe(true);
      const change = await owner.put('/tenant/settings', {
        currency: 'USD',
        timeZone: 'UTC',
        pricesIncludeTax: false,
        taxRounding: 'line',
      });
      expect(errorOf(change)).toEqual([409, 'CURRENCY_LOCKED']);
      // The other company has no currency yet.
      const otherUnits = (await other.get<Unit[]>('/tenant/units')).body.data;
      const cat = (await other.post('/tenant/categories', { name: 'C', parentId: null })).body.data;
      const tab = otherUnits.find((u) => u.code === 'TAB')!.id;
      const body = {
        ...product(),
        categoryId: cat.id,
        baseUnitId: tab,
        packaging: [{ ...product().packaging[0], unitId: tab }],
      };
      expect(errorOf(await other.post('/tenant/products', body))).toEqual([
        400,
        'CURRENCY_REQUIRED',
      ]);
    });
  });

  describe('costs', () => {
    it('are only in responses for callers with catalog.costs.read', async () => {
      const created = (await create(owner)).body.data;
      const levelsOf = async (client: Client) =>
        (await client.get<Product>(`/tenant/products/${created.id}`)).body;
      for (const client of [owner, admin, accountant, manager]) {
        const { data } = await levelsOf(client);
        expect(data.costsVisible).toBe(true);
        expect(data.packaging[1]!.cost).toBe(3_000);
      }
      for (const client of [cashier, branchPharmacist, companyPharmacist, marketing]) {
        const body = await levelsOf(client);
        expect(body.data.costsVisible).toBe(false);
        expect(body.data.packaging.every((l) => !('cost' in l))).toBe(true);
        expect(JSON.stringify(body)).not.toContain('3000');
      }
      const list = (await cashier.get<Product[]>('/tenant/products?limit=100')).body.data;
      expect(list.every((p) => p.packaging.every((l) => !('cost' in l)))).toBe(true);
      const lookup = await cashier.get(`/tenant/products/lookup?code=${created.sku}`);
      expect(JSON.stringify(lookup.body)).not.toContain('"cost"');
    });

    it('cannot be written without the permission, and survive such edits', async () => {
      const created = (await create(owner)).body.data;
      const edit = editOf(created, { name: 'By pharmacist' });
      expect(errorOf(await companyPharmacist.put(`/tenant/products/${created.id}`, edit))).toEqual([
        403,
        'COSTS_FORBIDDEN',
      ]);
      const withoutCost = {
        ...edit,
        packaging: edit.packaging.map((level) => omit(level, 'cost')),
      };
      const saved = await companyPharmacist.put<Product>(
        `/tenant/products/${created.id}`,
        withoutCost,
      );
      expect(saved.status).toBe(200);
      const seen = (await owner.get<Product>(`/tenant/products/${created.id}`)).body.data;
      expect(seen.packaging[1]!.cost).toBe(3_000);
    });
  });

  describe('access', () => {
    it.each([
      ['cashier', () => cashier],
      ['marketing manager', () => marketing],
      ['pharmacist at one branch', () => branchPharmacist],
      ['branch manager', () => manager],
    ])('a %s reads the catalog but cannot change it', async (_name, client) => {
      expect((await client().get('/tenant/products')).status).toBe(200);
      expect((await client().get('/tenant/units')).status).toBe(200);
      expect((await client().get('/tenant/categories')).status).toBe(200);
      expect((await client().get('/tenant/brands')).status).toBe(200);
      const body = product();
      body.packaging = body.packaging.map((level) => omit(level, 'cost'));
      expect((await client().post('/tenant/products', body)).status).toBe(403);
      expect((await client().post('/tenant/units', { code: 'NOPE', name: 'x' })).status).toBe(403);
      expect((await client().post('/tenant/brands', { name: 'Nope' })).status).toBe(403);
      expect(
        (await client().post('/tenant/categories', { name: 'Nope', parentId: null })).status,
      ).toBe(403);
    });

    it('a pharmacist with a company-wide role and admins manage the catalog', async () => {
      const body = product();
      body.packaging = body.packaging.map((level) => omit(level, 'cost'));
      expect((await companyPharmacist.post('/tenant/products', body)).status).toBe(201);
      expect((await admin.post('/tenant/brands', { name: 'By admin' })).status).toBe(201);
    });

    it('a custom role without catalog.read reaches no catalog route', async () => {
      const permissions = ['tenant.read', 'locations.read', 'settings.read'];
      await owner.post('/tenant/roles', { key: 'no-catalog', name: 'No catalog', permissions });
      const outsider = await api.join(owner, 'catalog-none@example.test', 'no-catalog');
      const created = (await create(owner)).body.data;
      for (const path of [
        '/tenant/products',
        `/tenant/products/${created.id}`,
        '/tenant/products/options',
        `/tenant/products/lookup?code=${created.sku}`,
        '/tenant/units',
        `/tenant/units/${unit('TAB')}`,
        '/tenant/brands',
        '/tenant/categories',
        `/tenant/categories/${categoryId}`,
      ]) {
        expect([path, (await outsider.get(path)).status]).toEqual([path, 403]);
      }
    });

    it('the platform admin cannot reach any catalog route', async () => {
      const created = (await create(owner)).body.data;
      for (const path of [
        '/tenant/products',
        `/tenant/products/${created.id}`,
        '/tenant/products/lookup?code=x',
        '/tenant/units',
        '/tenant/brands',
        '/tenant/categories',
      ]) {
        const reply = await platform.get(path);
        expect([401, 403]).toContain(reply.status);
        expect(JSON.stringify(reply.body)).not.toContain(created.sku);
      }
      expect([401, 403]).toContain((await platform.post('/tenant/brands', { name: 'x' })).status);
    });

    it('another company sees nothing and gets 404 for ids', async () => {
      const created = (await create(owner)).body.data;
      expect((await other.get(`/tenant/products/${created.id}`)).status).toBe(404);
      expect(
        (await other.put(`/tenant/products/${created.id}/status`, { status: 'inactive' })).status,
      ).toBe(404);
      expect((await other.get(`/tenant/units/${unit('TAB')}`)).status).toBe(404);
      expect((await other.get(`/tenant/categories/${categoryId}`)).status).toBe(404);
      const list = (await other.get<Product[]>('/tenant/products?limit=100')).body.data;
      expect(list.map((p) => p.id)).not.toContain(created.id);
      expect((await other.get(`/tenant/products/lookup?code=${created.sku}`)).status).toBe(404);
    });

    it('refuses writes without CSRF token or with a stale company tab', async () => {
      const reply = await owner.send(
        'post',
        '/tenant/brands',
        { name: 'No csrf' },
        {
          'x-csrf-token': 'wrong',
        },
      );
      expect(reply.status).toBe(403);
      const stale = await owner.send(
        'post',
        '/tenant/brands',
        { name: 'Stale' },
        {
          'x-expected-tenant': '0'.repeat(24),
        },
      );
      expect(errorOf(stale)).toEqual([409, 'TENANT_MISMATCH']);
    });

    it('rejects a company id or unknown fields in the body', async () => {
      const reply = await owner.post('/tenant/products', {
        ...product(),
        tenantId: '0'.repeat(24),
      });
      expect(errorOf(reply)).toEqual([400, 'VALIDATION_FAILED']);
    });

    it('records product changes in the audit log', async () => {
      const created = (await create(owner)).body.data;
      await owner.put(`/tenant/products/${created.id}`, editOf(created, { strength: '1 g' }));
      const log = (await owner.get('/tenant/audit-logs?limit=10')).body.data;
      expect(log[0]).toMatchObject({
        action: 'product.updated',
        targetType: 'product',
        targetId: created.id,
        metadata: { changed: ['strength'] },
      });
    });
  });
});
