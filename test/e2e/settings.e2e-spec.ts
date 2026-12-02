import { createApiContext, createTenant, type ApiContext, type Client } from '../utils/api-context';

interface TaxClass {
  id: string;
  code: string;
  rate: number;
  status: string;
  isDefault: boolean;
}

const SETTINGS = {
  currency: 'PKR',
  timeZone: 'Asia/Karachi',
  pricesIncludeTax: true,
  taxRounding: 'document',
};

describe('settings: currency, time zone, tax classes, document numbers', () => {
  let api: ApiContext;
  let owner: Client;
  let other: Client;
  let cashier: Client;
  let branch: string;
  let n = 0;

  const addTax = (client: Client, code = `T${++n}`, rate = 1_700) =>
    client.post<TaxClass>('/tenant/tax-classes', { code, name: `Tax ${code}`, rate });

  beforeAll(async () => {
    api = await createApiContext();
    owner = await api.user('settings-owner@example.test');
    other = await api.user('settings-other@example.test');
    await createTenant(owner, 'settings-a');
    await createTenant(other, 'settings-b');
    const location = { type: 'branch', code: 'MAIN', name: 'Main' };
    branch = (await owner.post('/tenant/locations', location)).body.data.id;
    cashier = await api.join(owner, 'settings-cashier@example.test', 'cashier', branch);
  });
  afterAll(() => api.close());

  describe('company settings', () => {
    it('starts without a currency and in UTC', async () => {
      expect((await other.get('/tenant/settings')).body.data).toEqual({
        currency: null,
        currencyDigits: null,
        timeZone: 'UTC',
        pricesIncludeTax: false,
        taxRounding: 'line',
        expiryWindows: [90, 60, 30],
        currencyLocked: false,
      });
    });

    it('saves, reports decimal places and writes the audit log', async () => {
      const saved = await owner.put('/tenant/settings', SETTINGS);
      expect(saved.status).toBe(200);
      expect(saved.body.data).toEqual({
        ...SETTINGS,
        currencyDigits: 2,
        expiryWindows: [90, 60, 30],
        currencyLocked: false,
      });
      const log = (await owner.get('/tenant/audit-logs')).body.data;
      expect(log[0]).toMatchObject({ action: 'settings.updated', targetType: 'settings' });
    });

    it.each([
      ['an unknown currency', { currency: 'XXY' }, 'INVALID_CURRENCY'],
      ['a lower-case currency', { currency: 'pkr' }, 'VALIDATION_FAILED'],
      ['an unknown time zone', { timeZone: 'Mars/Base' }, 'INVALID_TIME_ZONE'],
      ['an unknown rounding', { taxRounding: 'never' }, 'VALIDATION_FAILED'],
      ['a company id', { tenantId: '0'.repeat(24) }, 'VALIDATION_FAILED'],
    ])('rejects %s', async (_name, change, code) => {
      const reply = await owner.put('/tenant/settings', { ...SETTINGS, ...change });
      expect([reply.status, reply.body.error.code]).toEqual([400, code]);
    });

    it('lists the currencies and time zones the server accepts', async () => {
      const { currencies, timeZones } = (await cashier.get('/tenant/settings/options')).body.data;
      expect(currencies).toContainEqual({ code: 'KWD', digits: 3 });
      expect(timeZones).toContain('Asia/Karachi');
    });

    it('is readable by branch staff and changeable only with settings.manage', async () => {
      expect((await cashier.get('/tenant/settings')).body.data.currency).toBe('PKR');
      expect((await cashier.put('/tenant/settings', SETTINGS)).status).toBe(403);
    });

    it('is kept per company', async () => {
      expect((await other.get('/tenant/settings')).body.data.currency).toBeNull();
    });
  });

  describe('tax classes', () => {
    it('creates, changes and lists them, with codes unique per company', async () => {
      const created = await addTax(owner, 'GST');
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ code: 'GST', rate: 1_700, isDefault: false });
      expect((await addTax(other, 'GST')).status).toBe(201);
      const again = await addTax(owner, 'GST');
      expect([again.status, again.body.error.code]).toEqual([409, 'TAX_CLASS_CODE_TAKEN']);
      const path = `/tenant/tax-classes/${created.body.data.id}`;
      const changed = await owner.put(path, { name: 'Sales tax', rate: 1_800 });
      expect(changed.body.data).toMatchObject({ name: 'Sales tax', rate: 1_800 });
    });

    it('keeps one default, and an inactive class cannot be it', async () => {
      const [a, b] = [(await addTax(owner)).body.data, (await addTax(owner)).body.data];
      await owner.put(`/tenant/tax-classes/${a.id}/default`);
      await owner.put(`/tenant/tax-classes/${b.id}/default`);
      const list = (await owner.get<TaxClass[]>('/tenant/tax-classes')).body.data;
      expect(list.filter(({ isDefault }) => isDefault).map(({ id }) => id)).toEqual([b.id]);
      const off = await owner.put(`/tenant/tax-classes/${b.id}/status`, { status: 'inactive' });
      expect(off.body.data).toMatchObject({ status: 'inactive', isDefault: false });
      const refused = await owner.put(`/tenant/tax-classes/${b.id}/default`);
      expect([refused.status, refused.body.error.code]).toEqual([409, 'TAX_CLASS_INACTIVE']);
    });

    it.each([
      ['a rate above 100 %', { rate: 10_001 }],
      ['a fractional rate', { rate: 17.5 }],
      ['a negative rate', { rate: -1 }],
      ['a bad code', { code: 'a b' }],
      ['a missing name', { name: '' }],
    ])('rejects %s', async (_name, change) => {
      const body = { code: `R${++n}`, name: 'Rate', rate: 100, ...change };
      expect((await owner.post('/tenant/tax-classes', body)).status).toBe(400);
    });

    it('is invisible and unchangeable for other companies', async () => {
      const own = (await addTax(owner)).body.data.id;
      const replies = [
        await other.put(`/tenant/tax-classes/${own}`, { name: 'Hacked', rate: 0 }),
        await other.put(`/tenant/tax-classes/${own}/status`, { status: 'inactive' }),
        await other.put(`/tenant/tax-classes/${own}/default`),
      ];
      expect(replies.map(({ status }) => status)).toEqual([404, 404, 404]);
      const theirs = (await other.get<TaxClass[]>('/tenant/tax-classes')).body.data;
      expect(theirs.map(({ id }) => id)).not.toContain(own);
      const mine = (await owner.get<TaxClass[]>('/tenant/tax-classes')).body.data;
      expect(mine.find(({ id }) => id === own)).toMatchObject({ status: 'active', rate: 1_700 });
    });

    it('is readable by branch staff and changeable only with settings.manage', async () => {
      const own = (await addTax(owner)).body.data.id;
      expect((await cashier.get('/tenant/tax-classes')).status).toBe(200);
      expect((await addTax(cashier)).status).toBe(403);
      expect((await cashier.put(`/tenant/tax-classes/${own}/default`)).status).toBe(403);
    });
  });

  describe('document numbers', () => {
    it('lists every type with its format and an example', async () => {
      const list = (await cashier.get('/tenant/settings/numbering')).body.data;
      expect(list).toHaveLength(8);
      expect(list[0]).toEqual({
        type: 'sale',
        prefix: 'SAL',
        padding: 6,
        perLocation: true,
        example: 'SAL-MAIN-000001',
      });
    });

    it('changes a format, with prefixes unique among the types', async () => {
      const body = { prefix: 'INV', padding: 4, perLocation: false };
      const saved = await owner.put('/tenant/settings/numbering/sale', body);
      expect(saved.body.data).toEqual({ type: 'sale', ...body, example: 'INV-0001' });
      const taken = await owner.put('/tenant/settings/numbering/order', body);
      expect([taken.status, taken.body.error.code]).toEqual([409, 'PREFIX_TAKEN']);
      const list = (await other.get('/tenant/settings/numbering')).body.data;
      expect(list[0].prefix).toBe('SAL');
    });

    it.each([
      ['an unknown type', 'invoice', { prefix: 'X', padding: 4, perLocation: true }],
      ['a lower-case prefix', 'sale', { prefix: 'inv', padding: 4, perLocation: true }],
      ['too many digits', 'sale', { prefix: 'X', padding: 11, perLocation: true }],
    ])('rejects %s', async (_name, type, body) => {
      expect((await owner.put(`/tenant/settings/numbering/${type}`, body)).status).toBe(400);
    });

    it('is changeable only with settings.manage', async () => {
      const body = { prefix: 'CASH', padding: 4, perLocation: true };
      expect((await cashier.put('/tenant/settings/numbering/sale', body)).status).toBe(403);
    });
  });
});
