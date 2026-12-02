import { createApiContext, createTenant, type ApiContext, type Client } from '../utils/api-context';

interface Field {
  id: string;
  entity: string;
  key: string;
  type: string;
  label: string;
  order: number;
  status: string;
  required: boolean;
  validation: Record<string, unknown>;
  options: { key: string; label: string; status: string }[];
  defaultValue: unknown;
}

interface Record_ {
  id: string;
  customFields: Record<string, unknown>;
}

describe('custom fields', () => {
  let api: ApiContext;
  let owner: Client;
  let other: Client;
  let admin: Client;
  let cashier: Client;
  let manager: Client;
  let branch: string;
  let tenantId: string;
  let n = 0;

  const define = (client: Client, body: object) =>
    client.post<Field>('/tenant/custom-fields', { entity: 'employee', label: 'Field', ...body });
  const text = (client: Client, extra: object = {}) =>
    define(client, { key: `f${++n}`, type: 'text', ...extra });
  const employee = (extra: object = {}) => ({
    number: `E${++n}`,
    name: 'Person',
    status: 'active',
    locationIds: [branch],
    ...extra,
  });
  const errorOf = (reply: { status: number; body: { error: { code: string } } }) => [
    reply.status,
    reply.body.error?.code,
  ];

  beforeAll(async () => {
    api = await createApiContext();
    owner = await api.user('fields-owner@example.test');
    other = await api.user('fields-other@example.test');
    tenantId = await createTenant(owner, 'fields-a');
    await createTenant(other, 'fields-b');
    branch = (await owner.post('/tenant/locations', { type: 'branch', code: 'MAIN', name: 'Main' }))
      .body.data.id;
    admin = await api.join(owner, 'fields-admin@example.test', 'company-admin');
    cashier = await api.join(owner, 'fields-cashier@example.test', 'cashier', branch);
    manager = await api.join(owner, 'fields-manager@example.test', 'branch-manager', branch);
  });
  afterAll(() => api.close());

  describe('definitions', () => {
    it('lists the entities and types, with the available ones marked', async () => {
      const reply = await cashier.get('/tenant/custom-fields/options');
      expect(reply.status).toBe(200);
      const available = reply.body.data.entities.filter((e: { available: boolean }) => e.available);
      expect(available.map((e: { key: string }) => e.key)).toEqual([
        'employee',
        'location',
        'product',
        'category',
      ]);
      expect(reply.body.data.types).toHaveLength(12);
      expect(reply.body.data.types).toContainEqual({
        key: 'decimal',
        rules: ['scale', 'min', 'max'],
        options: false,
      });
    });

    it('creates a field in its normal form and writes the audit log', async () => {
      const reply = await define(owner, {
        key: 'blood_group',
        type: 'select',
        label: '  Blood group ',
        description: 'As on the ID card',
        options: [
          { key: 'a_pos', label: 'A+' },
          { key: 'o_neg', label: 'O-' },
        ],
        defaultValue: 'a_pos',
      });
      expect(reply.status).toBe(201);
      expect(reply.body.data).toMatchObject({
        entity: 'employee',
        key: 'blood_group',
        type: 'select',
        label: 'Blood group',
        required: false,
        status: 'active',
        validation: {},
        options: [
          { key: 'a_pos', label: 'A+', status: 'active' },
          { key: 'o_neg', label: 'O-', status: 'active' },
        ],
        defaultValue: 'a_pos',
      });
      const log = (await owner.get('/tenant/audit-logs')).body.data;
      expect(log[0]).toMatchObject({
        action: 'custom-field.created',
        targetType: 'custom-field',
        targetId: reply.body.data.id,
        metadata: { entity: 'employee', key: 'blood_group', type: 'select' },
      });
    });

    it('refuses a duplicate key in the same entity, but not in another one or company', async () => {
      expect((await text(owner, { key: 'badge' })).status).toBe(201);
      expect(errorOf(await text(owner, { key: 'badge' }))).toEqual([409, 'CUSTOM_FIELD_KEY_TAKEN']);
      expect((await text(owner, { key: 'badge', entity: 'location' })).status).toBe(201);
      expect((await text(other, { key: 'badge' })).status).toBe(201);
    });

    it.each([
      ['a bad key', { key: 'Bad Key', type: 'text' }, 'VALIDATION_FAILED'],
      ['an unknown type', { key: 'k1', type: 'formula' }, 'VALIDATION_FAILED'],
      ['an unknown entity', { key: 'k2', type: 'text', entity: 'planet' }, 'VALIDATION_FAILED'],
      ['an unknown property', { key: 'k3', type: 'text', tenantId: 'x' }, 'VALIDATION_FAILED'],
      [
        'an unknown rule',
        { key: 'k4', type: 'text', validation: { regex: '.*' } },
        'VALIDATION_FAILED',
      ],
      [
        'a rule of another type',
        { key: 'k5', type: 'text', validation: { scale: 2 } },
        'CUSTOM_FIELD_INVALID',
      ],
      [
        'options on a text field',
        { key: 'k6', type: 'text', options: [{ key: 'a', label: 'A' }] },
        'CUSTOM_FIELD_INVALID',
      ],
      ['a select without options', { key: 'k7', type: 'select' }, 'CUSTOM_FIELD_INVALID'],
      [
        'a default of the wrong type',
        { key: 'k8', type: 'number', defaultValue: 'x' },
        'CUSTOM_FIELD_INVALID',
      ],
      [
        'an entity without a module yet',
        { key: 'k9', type: 'text', entity: 'supplier' },
        'CUSTOM_FIELD_ENTITY_UNAVAILABLE',
      ],
    ])('rejects %s', async (_name, body, code) => {
      expect(errorOf(await define(owner, body))).toEqual([400, code]);
    });

    it('says which part of a definition is wrong', async () => {
      const reply = await define(owner, {
        key: 'k10',
        type: 'decimal',
        validation: { scale: 1, min: '5', max: '1.25' },
      });
      expect(reply.body.error.details).toEqual([
        { path: 'validation.max', message: 'Must be a decimal string with at most 1 places' },
      ]);
    });

    it('changes everything but key, entity and type', async () => {
      const field = (await text(owner, { key: 'fixed' })).body.data;
      const path = `/tenant/custom-fields/${field.id}`;
      const changed = await owner.put<Field>(path, {
        label: 'Renamed',
        required: true,
        validation: { maxLength: 20 },
      });
      expect(changed.body.data).toMatchObject({
        key: 'fixed',
        label: 'Renamed',
        required: true,
        validation: { maxLength: 20 },
      });
      for (const sneaky of [{ key: 'other' }, { type: 'number' }, { entity: 'location' }]) {
        const reply = await owner.put(path, { label: 'x', ...sneaky });
        expect(errorOf(reply)).toEqual([400, 'VALIDATION_FAILED']);
      }
      const stored = (await owner.get<Field>(path)).body.data;
      expect(stored).toMatchObject({
        key: 'fixed',
        type: 'text',
        entity: 'employee',
        label: 'Renamed',
      });
      await owner.put(path, { label: 'Renamed' });
    });

    it('keeps saved options: they can be deactivated, not removed', async () => {
      const options = [
        { key: 'x', label: 'X' },
        { key: 'y', label: 'Y' },
      ];
      const field = (await define(owner, { key: 'pick', type: 'select', options })).body.data;
      const path = `/tenant/custom-fields/${field.id}`;
      const removed = await owner.put(path, { label: 'Pick', options: [options[0]] });
      expect(errorOf(removed)).toEqual([400, 'CUSTOM_FIELD_INVALID']);
      const retired = await owner.put<Field>(path, {
        label: 'Pick',
        options: [options[0], { ...options[1], status: 'inactive' }],
      });
      expect(retired.body.data.options[1]).toEqual({ key: 'y', label: 'Y', status: 'inactive' });
    });

    it('deactivates instead of deleting, and the key stays reserved', async () => {
      const field = (await text(owner, { key: 'retired' })).body.data;
      expect((await owner.delete(`/tenant/custom-fields/${field.id}`)).status).toBe(404);
      const off = await owner.put<Field>(`/tenant/custom-fields/${field.id}/status`, {
        status: 'inactive',
      });
      expect(off.body.data.status).toBe('inactive');
      expect(errorOf(await text(owner, { key: 'retired' }))).toEqual([
        409,
        'CUSTOM_FIELD_KEY_TAKEN',
      ]);
      const active = (
        await owner.get<Field[]>('/tenant/custom-fields?entity=employee&status=active')
      ).body.data;
      expect(active.map(({ key }) => key)).not.toContain('retired');
      const log = (await owner.get('/tenant/audit-logs')).body.data;
      expect(log[0]).toMatchObject({ action: 'custom-field.inactive', targetId: field.id });
      await owner.put(`/tenant/custom-fields/${field.id}/status`, { status: 'active' });
    });

    it('reorders all fields of an entity', async () => {
      const list = async () =>
        (await owner.get<Field[]>('/tenant/custom-fields?entity=location')).body.data;
      const before = await list();
      const reversed = before.map(({ id }) => id).reverse();
      const reply = await owner.put<Field[]>('/tenant/custom-fields/order', {
        entity: 'location',
        ids: reversed,
      });
      expect(reply.status).toBe(200);
      expect(reply.body.data.map(({ id }) => id)).toEqual(reversed);
      expect((await list()).map(({ order }) => order)).toEqual(reversed.map((_, i) => i + 1));
      const partial = await owner.put('/tenant/custom-fields/order', {
        entity: 'location',
        ids: reversed.slice(1),
      });
      expect(errorOf(partial)).toEqual([400, 'CUSTOM_FIELD_ORDER_INVALID']);
    });
  });

  describe('access', () => {
    it('lets every starting role read, at its branch', async () => {
      for (const client of [cashier, manager, admin]) {
        expect((await client.get('/tenant/custom-fields?entity=employee')).status).toBe(200);
      }
    });

    it('lets owners and company admins manage, nobody else', async () => {
      expect((await text(admin)).status).toBe(201);
      const field = (await text(owner)).body.data;
      for (const client of [cashier, manager]) {
        expect((await text(client)).status).toBe(403);
        expect((await client.put(`/tenant/custom-fields/${field.id}`, { label: 'x' })).status).toBe(
          403,
        );
        const status = { status: 'inactive' };
        expect((await client.put(`/tenant/custom-fields/${field.id}/status`, status)).status).toBe(
          403,
        );
        const order = { entity: 'employee', ids: [field.id] };
        expect((await client.put('/tenant/custom-fields/order', order)).status).toBe(403);
      }
    });

    it('refuses changes to a company-wide reader without customFields.manage', async () => {
      const accountant = await api.join(owner, 'fields-accountant@example.test', 'accountant');
      expect((await accountant.get('/tenant/custom-fields')).status).toBe(200);
      const field = (await text(owner)).body.data;
      expect((await text(accountant)).status).toBe(403);
      const path = `/tenant/custom-fields/${field.id}`;
      expect((await accountant.put(path, { label: 'x' })).status).toBe(403);
      expect((await accountant.put(`${path}/status`, { status: 'inactive' })).status).toBe(403);
      const order = { entity: 'employee', ids: [field.id] };
      expect((await accountant.put('/tenant/custom-fields/order', order)).status).toBe(403);
    });

    it('refuses a custom role without customFields.read', async () => {
      await owner.post('/tenant/roles', {
        key: 'no-fields',
        name: 'No fields',
        permissions: ['tenant.read'],
      });
      const client = await api.join(owner, 'fields-none@example.test', 'no-fields');
      expect((await client.get('/tenant/custom-fields')).status).toBe(403);
      expect((await client.get('/tenant/custom-fields/options')).status).toBe(403);
    });

    it('hides fields of another company and refuses to change them', async () => {
      const own = (await text(owner)).body.data;
      const replies = [
        await other.get(`/tenant/custom-fields/${own.id}`),
        await other.put(`/tenant/custom-fields/${own.id}`, { label: 'Hacked' }),
        await other.put(`/tenant/custom-fields/${own.id}/status`, { status: 'inactive' }),
      ];
      expect(replies.map(({ status }) => status)).toEqual([404, 404, 404]);
      const theirs = (await other.get<Field[]>('/tenant/custom-fields')).body.data;
      expect(theirs.map(({ id }) => id)).not.toContain(own.id);
      const order = await other.put('/tenant/custom-fields/order', {
        entity: 'employee',
        ids: [...theirs.filter((f) => f.entity === 'employee').map(({ id }) => id), own.id],
      });
      expect(errorOf(order)).toEqual([400, 'CUSTOM_FIELD_ORDER_INVALID']);
      const mine = (await owner.get<Field>(`/tenant/custom-fields/${own.id}`)).body.data;
      expect(mine).toMatchObject({ label: 'Field', status: 'active' });
    });

    it('answers a malformed id like an unknown one', async () => {
      expect((await owner.get('/tenant/custom-fields/nope')).status).toBe(404);
    });

    it('needs the CSRF token and refuses a stale tab', async () => {
      const body = { entity: 'employee', key: `csrf${++n}`, type: 'text', label: 'x' };
      const noToken = await owner.send('post', '/tenant/custom-fields', body, {
        'x-csrf-token': '',
      });
      expect(errorOf(noToken)).toEqual([403, 'CSRF_FAILED']);
      const headers = { 'x-expected-tenant': '0'.repeat(24) };
      const stale = await owner.send('post', '/tenant/custom-fields', body, headers);
      expect(errorOf(stale)).toEqual([409, 'TENANT_MISMATCH']);
      const fine = await owner.send('post', '/tenant/custom-fields', body, {
        'x-expected-tenant': tenantId,
      });
      expect(fine.status).toBe(201);
    });
  });

  describe('values on employees', () => {
    beforeAll(async () => {
      await define(owner, { key: 'salary_rate', type: 'decimal', validation: { scale: 2 } });
      await define(owner, { key: 'shoe_size', type: 'number', validation: { min: 30, max: 50 } });
      await define(owner, { key: 'first_aid', type: 'boolean' });
      await define(owner, { key: 'joined_on', type: 'date' });
      await define(owner, {
        key: 'languages',
        type: 'multi_select',
        options: [
          { key: 'en', label: 'English' },
          { key: 'ur', label: 'Urdu' },
        ],
      });
      await define(owner, { key: 'website', type: 'url' });
    });

    it('still works without custom fields, as before', async () => {
      const reply = await owner.post<Record_>('/tenant/employees', employee());
      expect(reply.status).toBe(201);
      expect(reply.body.data.customFields).toEqual({});
    });

    it('stores every type and returns decimals as strings without losing digits', async () => {
      const values = {
        salary_rate: '123456789012345.67',
        shoe_size: 42,
        first_aid: false,
        joined_on: '2024-02-29',
        languages: ['ur', 'en'],
        website: 'https://example.test/sara',
        blood_group: 'o_neg',
      };
      const reply = await owner.post<Record_>(
        '/tenant/employees',
        employee({ customFields: values }),
      );
      expect(reply.status).toBe(201);
      expect(reply.body.data.customFields).toEqual(values);
      const read = await cashier.get<Record_>(`/tenant/employees/${reply.body.data.id}`);
      expect(read.status).toBe(403);
      const viewed = await manager.get<Record_>(`/tenant/employees/${reply.body.data.id}`);
      expect(viewed.body.data.customFields).toEqual(values);
    });

    it('reports every invalid value with its key', async () => {
      const reply = await owner.post(
        '/tenant/employees',
        employee({
          customFields: { shoe_size: 60, salary_rate: 1.5, unknown_key: 'x', languages: ['fr'] },
        }),
      );
      expect(errorOf(reply)).toEqual([400, 'CUSTOM_FIELD_VALUES_INVALID']);
      expect(reply.body.error.details).toEqual([
        { key: 'shoe_size', code: 'TOO_LARGE', message: 'Must be at most 50' },
        {
          key: 'salary_rate',
          code: 'INVALID_TYPE',
          message: 'Must be a decimal number as a string',
        },
        { key: 'unknown_key', code: 'UNKNOWN_FIELD', message: 'There is no such field' },
        {
          key: 'languages',
          code: 'INVALID_OPTION',
          message: 'Contains an option that is not available',
        },
      ]);
    });

    it.each([
      ['a list', ['x']],
      ['a string', 'x'],
    ])('rejects %s instead of an object', async (_name, customFields) => {
      const reply = await owner.post('/tenant/employees', employee({ customFields }));
      expect(errorOf(reply)).toEqual([400, 'VALIDATION_FAILED']);
    });

    it('never lets a key reach the prototype', async () => {
      const raw =
        `{"number":"P${++n}","name":"P","status":"active","locationIds":["${branch}"],` +
        '"customFields":{"__proto__":{"polluted":true}}}';
      const reply = await owner.send('post', '/tenant/employees', JSON.parse(raw) as object);
      expect([201, 400]).toContain(reply.status);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      if (reply.status === 201) expect(reply.body.data.customFields).toEqual({});
    });

    it('merges on update: missing keys stay, null clears', async () => {
      const created = await owner.post<Record_>(
        '/tenant/employees',
        employee({
          customFields: { shoe_size: 40, first_aid: true },
        }),
      );
      const { id } = created.body.data;
      const body = employee({ customFields: { shoe_size: null, joined_on: '2020-01-01' } });
      const updated = await owner.put<Record_>(`/tenant/employees/${id}`, body);
      expect(updated.body.data.customFields).toEqual({ first_aid: true, joined_on: '2020-01-01' });
      const withoutValues = await owner.put<Record_>(`/tenant/employees/${id}`, employee());
      expect(withoutValues.body.data.customFields).toEqual({
        first_aid: true,
        joined_on: '2020-01-01',
      });
    });

    it('keeps values of inactive fields readable and refuses to write them', async () => {
      const field = (await define(owner, { key: 'locker', type: 'text' })).body.data;
      const created = await owner.post<Record_>(
        '/tenant/employees',
        employee({
          customFields: { locker: 'B4' },
        }),
      );
      await owner.put(`/tenant/custom-fields/${field.id}/status`, { status: 'inactive' });
      const path = `/tenant/employees/${created.body.data.id}`;
      expect((await owner.get<Record_>(path)).body.data.customFields).toEqual({ locker: 'B4' });
      const write = await owner.put(path, employee({ customFields: { locker: 'C1' } }));
      expect(errorOf(write)).toEqual([400, 'CUSTOM_FIELD_VALUES_INVALID']);
      const other = await owner.put<Record_>(path, employee({ customFields: { first_aid: true } }));
      expect(other.body.data.customFields).toEqual({ locker: 'B4', first_aid: true });
    });

    it('needs a required field added later at the next edit, but not to link a login', async () => {
      const created = (await owner.post<Record_>('/tenant/employees', employee())).body.data;
      const field = (await define(owner, { key: 'emergency_phone', type: 'phone', required: true }))
        .body.data;
      const path = `/tenant/employees/${created.id}`;
      expect((await owner.get<Record_>(path)).body.data.customFields).toEqual({});
      const link = await owner.put(`${path}/login`, { membershipId: null });
      expect(link.status).toBe(200);
      expect(errorOf(await owner.put(path, employee()))).toEqual([
        400,
        'CUSTOM_FIELD_VALUES_INVALID',
      ]);
      const filled = await owner.put<Record_>(
        path,
        employee({
          customFields: { emergency_phone: '+92 300 1234567' },
        }),
      );
      expect(filled.body.data.customFields).toEqual({ emergency_phone: '+92 300 1234567' });
      await owner.put(`/tenant/custom-fields/${field.id}/status`, { status: 'inactive' });
    });

    it('writing values needs the record permission, not customFields.manage', async () => {
      const reply = await manager.post<Record_>(
        '/tenant/employees',
        employee({
          customFields: { first_aid: true },
        }),
      );
      expect(reply.status).toBe(201);
      expect(reply.body.data.customFields).toEqual({ first_aid: true });
    });

    it('does not accept fields of another entity', async () => {
      await define(owner, { entity: 'location', key: 'floor_plan', type: 'text' });
      const reply = await owner.post(
        '/tenant/employees',
        employee({
          customFields: { floor_plan: 'x' },
        }),
      );
      expect(errorOf(reply)).toEqual([400, 'CUSTOM_FIELD_VALUES_INVALID']);
      expect(reply.body.error.details).toEqual([
        { key: 'floor_plan', code: 'UNKNOWN_FIELD', message: 'There is no such field' },
      ]);
    });

    it('does not accept fields of another company', async () => {
      await define(other, { key: 'their_secret', type: 'text' });
      const reply = await owner.post(
        '/tenant/employees',
        employee({
          customFields: { their_secret: 'x' },
        }),
      );
      expect(errorOf(reply)).toEqual([400, 'CUSTOM_FIELD_VALUES_INVALID']);
    });
  });

  describe('values on locations', () => {
    it('stores values on create and update, and status changes leave them alone', async () => {
      await define(owner, { entity: 'location', key: 'licence_no', type: 'text', required: true });
      const missing = await owner.post('/tenant/locations', {
        type: 'branch',
        code: 'NOLIC',
        name: 'No',
      });
      expect(errorOf(missing)).toEqual([400, 'CUSTOM_FIELD_VALUES_INVALID']);
      const created = await owner.post<Record_>('/tenant/locations', {
        type: 'warehouse',
        code: 'WH1',
        name: 'Store',
        customFields: { licence_no: 'L-1' },
      });
      expect(created.body.data.customFields).toEqual({ licence_no: 'L-1' });
      const path = `/tenant/locations/${created.body.data.id}`;
      const off = await owner.put<Record_>(`${path}/status`, { status: 'inactive' });
      expect(off.body.data.customFields).toEqual({ licence_no: 'L-1' });
      await owner.put(`${path}/status`, { status: 'active' });
      const renamed = await owner.put<Record_>(path, { name: 'Store 2' });
      expect(renamed.body.data.customFields).toEqual({ licence_no: 'L-1' });
    });

    it('an old branch gets the required value at its next edit', async () => {
      const path = `/tenant/locations/${branch}`;
      expect((await owner.get<Record_>(path)).body.data.customFields).toEqual({});
      expect(errorOf(await owner.put(path, { name: 'Main' }))).toEqual([
        400,
        'CUSTOM_FIELD_VALUES_INVALID',
      ]);
      const fixed = await owner.put<Record_>(path, {
        name: 'Main',
        customFields: { licence_no: 'L-0' },
      });
      expect(fixed.body.data.customFields).toEqual({ licence_no: 'L-0' });
    });
  });
});
