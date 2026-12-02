import { createApiContext, createTenant, type ApiContext, type Client } from '../utils/api-context';

interface Item {
  id: string;
  key: string;
  code: string;
  name: string;
  number: string;
  status: string;
  userId: string;
  locationIds: string[];
  hasLogin: boolean;
}

describe('locations, branch access and employees', () => {
  let api: ApiContext;
  let owner: Client;
  let other: Client;
  let n = 0;
  let north: string;
  let south: string;
  let foreign: string;

  const ids = async (client: Client, path: string) =>
    (await client.get<Item[]>(`/tenant/${path}?limit=100`)).body.data.map(({ id }) => id).sort();
  const addLocation = async (client: Client, type = 'branch', code = `L${++n}`) =>
    client.post<Item>('/tenant/locations', { type, code, name: `Location ${code}` });
  const roleId = async (key: string, client = owner) =>
    (await client.get<Item[]>('/tenant/roles')).body.data.find((r) => r.key === key)!.id;
  const memberId = async (of: Client) => {
    const me = (await of.get<{ user: { id: string } }>('/auth/me')).body.data.user.id;
    const members = (await owner.get<Item[]>('/tenant/members?limit=100')).body.data;
    return members.find(({ userId }) => userId === me)!.id;
  };
  const employee = (locationIds: string[], extra = {}) => ({
    number: `E${++n}`,
    name: 'Person',
    status: 'active',
    locationIds,
    ...extra,
  });
  const addEmployee = (client: Client, locationIds: string[]) =>
    client.post<Item>('/tenant/employees', employee(locationIds));

  beforeAll(async () => {
    api = await createApiContext();
    owner = await api.user('owner@example.test');
    other = await api.user('other@example.test');
    await createTenant(owner, 'org-a');
    await createTenant(other, 'org-b');
    north = (await addLocation(owner)).body.data.id;
    south = (await addLocation(owner)).body.data.id;
    foreign = (await addLocation(other)).body.data.id;
  });
  afterAll(() => api.close());

  describe('locations', () => {
    it('keeps branches and warehouses in one list, filterable by type', async () => {
      const id = (await addLocation(owner, 'warehouse')).body.data.id;
      const path = '/tenant/locations?type=warehouse&limit=100';
      const found = (await owner.get<Item[]>(path)).body.data;
      expect(found.map((l) => l.id)).toEqual([id]);
    });

    it('has codes unique per company, not globally', async () => {
      expect((await addLocation(owner, 'branch', 'MAIN')).status).toBe(201);
      expect((await addLocation(other, 'branch', 'MAIN')).status).toBe(201);
      const again = await addLocation(owner, 'warehouse', 'MAIN');
      expect([again.status, again.body.error.code]).toEqual([409, 'LOCATION_CODE_TAKEN']);
    });

    it('stores details and opening hours', async () => {
      const id = (await addLocation(owner)).body.data.id;
      const details = {
        name: 'Renamed',
        phone: '123',
        email: 'branch@example.test',
        address: 'Street 1',
        city: 'City',
        openingHours: [{ day: 1, opens: '09:00', closes: '21:00' }],
      };
      expect((await owner.put(`/tenant/locations/${id}`, details)).status).toBe(200);
      expect((await owner.get(`/tenant/locations/${id}`)).body.data).toMatchObject(details);
    });

    it.each([
      ['bad type', { type: 'shop' }],
      ['bad code', { code: 'a b' }],
      ['bad time', { openingHours: [{ day: 1, opens: '25:00', closes: '21:00' }] }],
      ['bad email', { email: 'nope' }],
      ['a company id', { tenantId: '0'.repeat(24) }],
    ])('rejects %s', async (_name, change) => {
      const body = { type: 'branch', code: `X${++n}`, name: 'Name', ...change };
      expect((await owner.post('/tenant/locations', body)).status).toBe(400);
    });

    it('is invisible and unchangeable for other companies', async () => {
      const replies = [
        await other.get(`/tenant/locations/${north}`),
        await other.put(`/tenant/locations/${north}`, { name: 'Hacked' }),
        await other.put(`/tenant/locations/${north}/status`, { status: 'inactive' }),
      ];
      expect(replies.map(({ status }) => status)).toEqual([404, 404, 404]);
      expect(await ids(other, 'locations')).not.toContain(north);
      expect((await owner.get(`/tenant/locations/${north}`)).body.data.status).toBe('active');
    });
  });

  describe('branch access', () => {
    it('shows branch staff only their own locations', async () => {
      const cashier = await api.join(owner, 'cashier-n@example.test', 'cashier', north);
      expect(await ids(cashier, 'locations')).toEqual([north]);
      expect((await cashier.get(`/tenant/locations/${south}`)).status).toBe(404);
      expect((await cashier.get('/tenant')).status).toBe(200);
    });

    it('shows company-wide staff all locations', async () => {
      const accountant = await api.join(owner, 'acc@example.test', 'accountant');
      expect(await ids(accountant, 'locations')).toEqual(await ids(owner, 'locations'));
    });

    it('reports permissions per location to the client', async () => {
      const manager = await api.join(owner, 'bm-me@example.test', 'branch-manager', north);
      const { tenant } = (await manager.get('/auth/me')).body.data;
      expect(tenant.permissions).toEqual([]);
      expect(tenant.locations).toHaveLength(1);
      expect(tenant.locations[0].locationId).toBe(north);
      expect(tenant.locations[0].permissions).toContain('employees.manage');
    });

    it('gives one person different rights at different branches', async () => {
      const person = await api.join(owner, 'two-roles@example.test', 'branch-manager', north);
      const assignments = [
        { roleId: await roleId('branch-manager'), locationId: north },
        { roleId: await roleId('cashier'), locationId: south },
      ];
      const path = `/tenant/members/${await memberId(person)}/roles`;
      expect((await owner.put(path, { assignments })).status).toBe(200);
      expect(await ids(person, 'locations')).toEqual([north, south].sort());
      expect((await addEmployee(person, [north])).status).toBe(201);
      expect((await addEmployee(person, [south])).status).toBe(403);
    });

    it('keeps company matters closed to branch roles', async () => {
      const manager = await api.join(owner, 'bm-closed@example.test', 'branch-manager', north);
      for (const path of ['members', 'invitations', 'roles', 'permissions', 'audit-logs']) {
        expect([path, (await manager.get(`/tenant/${path}`)).status]).toEqual([path, 403]);
      }
      expect((await addLocation(manager)).status).toBe(403);
      const status = { status: 'inactive' };
      expect((await manager.put(`/tenant/locations/${north}/status`, status)).status).toBe(403);
    });

    it('never turns a local permission into a company-wide one', async () => {
      const body = {
        key: 'local-admin',
        name: 'Local',
        permissions: [
          'members.manage',
          'members.read',
          'locations.manage',
          'locations.read',
          'tenant.read',
        ],
      };
      await owner.post('/tenant/roles', body);
      const local = await api.join(owner, 'local-admin@example.test', 'local-admin', north);
      expect((await local.get('/tenant/members')).status).toBe(403);
      expect((await local.delete(`/tenant/members/${await memberId(local)}`)).status).toBe(403);
      expect((await addLocation(local)).status).toBe(403);
      expect((await local.put(`/tenant/locations/${north}`, { name: 'North' })).status).toBe(200);
      expect((await local.put(`/tenant/locations/${south}`, { name: 'Hacked' })).status).toBe(404);
    });

    it('loses access at once when the assignment or the location ends', async () => {
      const id = (await addLocation(owner)).body.data.id;
      const cashier = await api.join(owner, 'ending@example.test', 'cashier', id);
      expect(await ids(cashier, 'locations')).toEqual([id]);
      await owner.put(`/tenant/locations/${id}/status`, { status: 'inactive' });
      expect((await cashier.get('/tenant/locations')).status).toBe(403);
      await owner.put(`/tenant/locations/${id}/status`, { status: 'active' });
      expect(await ids(cashier, 'locations')).toEqual([id]);
      const assignments = [{ roleId: await roleId('cashier'), locationId: north }];
      await owner.put(`/tenant/members/${await memberId(cashier)}/roles`, { assignments });
      expect(await ids(cashier, 'locations')).toEqual([north]);
    });

    it.each([
      ['a location of another company', () => foreign, 'cashier', 'LOCATION_NOT_FOUND'],
      ['an unknown location', () => '0'.repeat(24), 'cashier', 'LOCATION_NOT_FOUND'],
      ['an owner of a single branch', () => north, 'company-owner', 'OWNER_IS_COMPANY_WIDE'],
    ])('refuses %s', async (_name, location, key, code) => {
      const assignments = [{ roleId: await roleId(key), locationId: location() }];
      const body = { email: 'refused@example.test', assignments };
      expect((await owner.post('/tenant/invitations', body)).body.error.code).toBe(code);
    });

    it('cannot be widened by someone who holds a role only locally', async () => {
      const permissions = [
        'members.manage',
        'members.read',
        'roles.read',
        'tenant.read',
        'locations.read',
        'settings.read',
        'customFields.read',
        'catalog.read',
        'inventory.read',
      ];
      await owner.post('/tenant/roles', { key: 'hr', name: 'HR', permissions });
      const hr = await api.join(owner, 'hr@example.test', 'hr');
      const target = await api.join(owner, 'target@example.test', 'cashier', north);
      const path = `/tenant/members/${await memberId(target)}/roles`;
      const give = async (key: string, locationId: string | null) => {
        const assignments = [{ roleId: await roleId(key, hr), locationId }];
        return (await hr.put(path, { assignments })).body.error?.code;
      };
      expect(await give('branch-manager', north)).toBe('PRIVILEGE_EXCEEDED');
      expect(await give('company-admin', null)).toBe('PRIVILEGE_EXCEEDED');
      expect(await give('cashier', south)).toBeUndefined();
    });
  });

  describe('employees', () => {
    it('exist without a login', async () => {
      const reply = await addEmployee(owner, [north]);
      expect(reply.status).toBe(201);
      expect(reply.body.data.hasLogin).toBe(false);
    });

    it('are limited to the branch of the manager', async () => {
      const manager = await api.join(owner, 'bm-emp@example.test', 'branch-manager', north);
      const mine = (await addEmployee(owner, [north])).body.data.id;
      const theirs = (await addEmployee(owner, [south])).body.data.id;
      const list = await ids(manager, 'employees');
      expect(list).toContain(mine);
      expect(list).not.toContain(theirs);
      expect((await manager.get(`/tenant/employees/${theirs}`)).status).toBe(404);
      const change = employee([north]);
      expect((await manager.put(`/tenant/employees/${theirs}`, change)).status).toBe(404);
      expect((await manager.put(`/tenant/employees/${mine}`, change)).status).toBe(200);
    });

    it('cannot be moved into or out of a foreign branch by its manager', async () => {
      const manager = await api.join(owner, 'bm-move@example.test', 'branch-manager', north);
      const mine = (await addEmployee(owner, [north])).body.data.id;
      const both = (await addEmployee(owner, [north, south])).body.data.id;
      const put = async (id: string, at: string[]) =>
        (await manager.put(`/tenant/employees/${id}`, employee(at))).body.error?.code;
      expect(await put(mine, [south])).toBe('LOCATION_FORBIDDEN');
      expect(await put(mine, [north, south])).toBe('LOCATION_FORBIDDEN');
      expect(await put(both, [north])).toBe('LOCATION_FORBIDDEN');
      const kept = (await owner.get<Item>(`/tenant/employees/${both}`)).body.data;
      expect(kept.locationIds.sort()).toEqual([north, south].sort());
    });

    it('do not reveal other branches to a branch manager', async () => {
      const manager = await api.join(owner, 'bm-hide@example.test', 'branch-manager', north);
      const both = (await addEmployee(owner, [north, south])).body.data.id;
      const seen = (await manager.get<Item>(`/tenant/employees/${both}`)).body.data;
      expect(seen.locationIds).toEqual([north]);
    });

    it('are closed to roles without permission', async () => {
      const cashier = await api.join(owner, 'cashier-emp@example.test', 'cashier', north);
      expect((await cashier.get('/tenant/employees')).status).toBe(403);
      expect((await addEmployee(cashier, [north])).status).toBe(403);
    });

    it('are invisible and unchangeable for other companies', async () => {
      const id = (await addEmployee(owner, [north])).body.data.id;
      expect((await other.get(`/tenant/employees/${id}`)).status).toBe(404);
      const change = employee([foreign]);
      expect((await other.put(`/tenant/employees/${id}`, change)).status).toBe(404);
      expect((await addEmployee(other, [north])).body.error.code).toBe('LOCATION_NOT_FOUND');
      expect(await ids(other, 'employees')).not.toContain(id);
    });

    it('can be narrowed to one location, but never widened', async () => {
      const manager = await api.join(owner, 'bm-filter@example.test', 'branch-manager', north);
      const mine = (await addEmployee(owner, [north])).body.data.id;
      const theirs = (await addEmployee(owner, [south])).body.data.id;
      const both = (await addEmployee(owner, [north, south])).body.data.id;
      const at = async (client: Client, locationId: string) => {
        const path = `/tenant/employees?limit=100&locationId=${locationId}`;
        return (await client.get<Item[]>(path)).body.data.map(({ id }) => id);
      };
      const inSouth = await at(owner, south);
      expect(inSouth).toEqual(expect.arrayContaining([theirs, both]));
      expect(inSouth).not.toContain(mine);
      expect(await at(manager, north)).toEqual(expect.arrayContaining([mine, both]));
      expect(await at(manager, south)).toEqual([]);
      expect(await at(owner, foreign)).toEqual([]);
      const bad = await owner.get('/tenant/employees?locationId[$ne]=x');
      expect(bad.status).toBe(400);
      expect((await owner.get('/tenant/employees?locationId=x')).status).toBe(400);
    });

    it('have numbers unique per company', async () => {
      const body = employee([north]);
      await owner.post('/tenant/employees', body);
      const again = await owner.post('/tenant/employees', body);
      expect(again.body.error.code).toBe('EMPLOYEE_NUMBER_TAKEN');
      const elsewhere = { ...body, locationIds: [foreign] };
      expect((await other.post('/tenant/employees', elsewhere)).status).toBe(201);
    });

    it('link to one login of the same company and lose it with the membership', async () => {
      const person = await api.join(owner, 'linked@example.test', 'cashier', north);
      const membershipId = await memberId(person);
      const [a, b] = [
        (await addEmployee(owner, [north])).body.data.id,
        (await addEmployee(owner, [north])).body.data.id,
      ];
      const link = (client: Client, id: string, value: string | null) =>
        client.put<Item>(`/tenant/employees/${id}/login`, { membershipId: value });
      expect((await link(owner, a, membershipId)).body.data.hasLogin).toBe(true);
      expect((await link(owner, b, membershipId)).body.error.code).toBe('LOGIN_ALREADY_LINKED');
      expect((await link(owner, b, '0'.repeat(24))).status).toBe(404);
      const foreignMember = (await other.get<Item[]>('/tenant/members')).body.data[0]!.id;
      expect((await link(owner, b, foreignMember)).status).toBe(404);
      const manager = await api.join(owner, 'bm-link@example.test', 'branch-manager', north);
      expect((await link(manager, b, null)).status).toBe(403);
      await owner.delete(`/tenant/members/${membershipId}`);
      expect((await owner.get<Item>(`/tenant/employees/${a}`)).body.data.hasLogin).toBe(false);
    });
  });
});
