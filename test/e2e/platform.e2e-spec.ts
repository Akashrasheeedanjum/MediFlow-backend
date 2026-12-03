import { UserRepository } from '../../src/modules/identity/domain/repositories/user.repository';
import { AccessCatalogService } from '../../src/modules/tenancy/application/access-catalog.service';
import {
  companyWide,
  createApiContext,
  createTenant,
  PASSWORD,
  type ApiContext,
  type Client,
} from '../utils/api-context';

interface PlatformTenant {
  id: string;
  status: string;
  adminEmail: string;
  adminJoined: boolean;
}

async function platformAdmin(api: ApiContext, email: string): Promise<Client> {
  const users = api.app.get<UserRepository>(UserRepository, { strict: false });
  const client = await api.user(email);
  const role = await api.app.get(AccessCatalogService).ensureSuperAdminRole();
  await users.addPlatformRole((await users.findByEmail(email))!.id, role.id);
  return client;
}

describe('platform boundary', () => {
  let api: ApiContext;
  let admin: Client;
  let n = 0;
  beforeAll(async () => {
    api = await createApiContext();
    admin = await platformAdmin(api, 'root@example.test');
  });
  afterAll(() => api.close());

  const settings = (selfRegistration: boolean, requireApproval = false) =>
    admin.put('/platform/settings', { selfRegistration, requireApproval });
  const newCompany = async (adminEmail = `admin-${++n}@example.test`) => {
    const body = { name: 'Pharmacy', slug: `pharmacy-${++n}`, adminEmail };
    const reply = await admin.post<PlatformTenant>('/platform/tenants', body);
    return { reply, id: reply.body.data?.id, adminEmail, slug: body.slug };
  };
  const accept = async (email: string) => {
    const client = api.client();
    await client.fetchCsrf();
    const token = api.outbox.tokenFor(email, 'tenant-invitation');
    const body = { token, password: PASSWORD, displayName: 'Admin' };
    const reply = await client.post('/auth/invitations/accept', body);
    await client.fetchCsrf();
    return { client, reply, token };
  };

  describe('creating a pharmacy', () => {
    it('creates an empty company and invites its admin', async () => {
      const { reply, adminEmail, id } = await newCompany();
      expect(reply.status).toBe(201);
      expect(reply.body.data).toMatchObject({ status: 'active', adminEmail, adminJoined: false });
      const members = api.connection.collection('memberships');
      expect((await members.find().toArray()).filter((m) => String(m.tenantId) === id)).toEqual([]);
    });

    it('lets the invited admin create an account and own the company', async () => {
      const { adminEmail, id } = await newCompany();
      const { client, reply } = await accept(adminEmail);
      expect(reply.status).toBe(201);
      await client.selectTenant(id);
      const me = (await client.get('/auth/me')).body.data;
      expect(me.tenant).toMatchObject({ tenantId: id, isOwner: true });
      expect(me.user).toMatchObject({ email: adminEmail, emailVerified: true });
      expect(me.platformPermissions).toEqual([]);
      expect((await client.get('/platform/tenants')).status).toBe(403);
      const list = (await admin.get<PlatformTenant[]>('/platform/tenants?limit=100')).body.data;
      expect(list.find((t) => t.id === id)?.adminJoined).toBe(true);
    });

    it('lets an existing account accept after signing in, not through the public route', async () => {
      const email = 'existing@example.test';
      const client = await api.user(email);
      await newCompany(email);
      const { reply, token } = await accept(email);
      expect([reply.status, reply.body.error.code]).toEqual([409, 'ACCOUNT_EXISTS']);
      const direct = await client.post('/tenants/invitations/accept', { token });
      expect(direct.status).toBe(200);
    });

    it('previews only for holders of the token', async () => {
      const { adminEmail } = await newCompany();
      const client = api.client();
      await client.fetchCsrf();
      const token = api.outbox.tokenFor(adminEmail, 'tenant-invitation');
      const sent = api.outbox.messages.find((m) => m.token === token)!;
      expect(sent.expiresAt!.getTime() - Date.now()).toBeGreaterThan(6 * 86_400_000);
      const good = await client.post('/auth/invitations/preview', { token });
      expect(good.body.data).toEqual({
        companyName: 'Pharmacy',
        email: adminEmail,
        accountExists: false,
      });
      const bad = await client.post('/auth/invitations/preview', { token: 'x'.repeat(43) });
      expect(bad.body.error.code).toBe('INVITATION_INVALID');
    });

    it('works once, also when used at the same time', async () => {
      const { adminEmail, id } = await newCompany();
      const replies = await Promise.all([
        accept(adminEmail),
        accept(adminEmail),
        accept(adminEmail),
      ]);
      expect(replies.filter(({ reply }) => reply.status === 201)).toHaveLength(1);
      const members = await api.connection.collection('memberships').find().toArray();
      expect(members.filter((m) => String(m.tenantId) === id)).toHaveLength(1);
    });

    it('leaves nothing behind when the short name is taken', async () => {
      const { slug } = await newCompany();
      const before = await api.connection.collection('roles').countDocuments();
      const sent = api.outbox.messages.length;
      const body = { name: 'Copy', slug, adminEmail: 'copy@example.test' };
      expect((await admin.post('/platform/tenants', body)).body.error.code).toBe('SLUG_TAKEN');
      expect(await api.connection.collection('roles').countDocuments()).toBe(before);
      expect(api.outbox.messages).toHaveLength(sent);
    });

    it('is closed to everyone else', async () => {
      const owner = await api.user('some-owner@example.test');
      await createTenant(owner, 'some-owner');
      const body = { name: 'X Y', slug: 'x-y-z', adminEmail: 'x@example.test' };
      expect((await owner.post('/platform/tenants', body)).status).toBe(403);
      expect((await owner.get('/platform/settings')).status).toBe(403);
      expect((await owner.put('/platform/settings', {})).status).toBe(403);
    });
  });

  describe('separation of platform and company accounts', () => {
    it('refuses a platform account as pharmacy admin', async () => {
      for (const email of ['root@example.test', 'ROOT@example.test']) {
        const { reply } = await newCompany(email);
        expect(reply.body.error.code).toBe('PLATFORM_USER_SEPARATE');
      }
    });

    it('refuses to let a platform account create its own company', async () => {
      const reply = await admin.post('/tenants', { name: 'Mine', slug: 'mine-mine' });
      expect(reply.body.error.code).toBe('PLATFORM_USER_SEPARATE');
    });

    it('refuses invitations that a platform account received from a company', async () => {
      const owner = await api.user('inviting@example.test');
      await createTenant(owner, 'inviting');
      const roles = (await owner.get<{ id: string; key: string }[]>('/tenant/roles')).body.data;
      const assignments = companyWide(roles.find(({ key }) => key === 'company-admin')!.id);
      await owner.post('/tenant/invitations', { email: 'root@example.test', assignments });
      const token = api.outbox.tokenFor('root@example.test', 'tenant-invitation');
      const reply = await admin.post('/tenants/invitations/accept', { token });
      expect(reply.body.error.code).toBe('INVITATION_INVALID');
    });

    it('gives no company to an account that became a platform account later', async () => {
      const client = await api.user('promoted@example.test');
      const id = await createTenant(client, 'promoted');
      const users = api.app.get<UserRepository>(UserRepository, { strict: false });
      const role = await api.app.get(AccessCatalogService).ensureSuperAdminRole();
      await users.addPlatformRole((await users.findByEmail('promoted@example.test'))!.id, role.id);
      expect((await client.get('/auth/me')).body.data.tenant).toBeNull();
      expect((await client.get('/tenant')).status).toBe(403);
      expect((await client.selectTenant(id)).status).toBe(404);
    });

    it('cannot invite an admin once one has joined', async () => {
      const { adminEmail, id } = await newCompany();
      await accept(adminEmail);
      const body = { adminEmail: 'second@example.test' };
      const reply = await admin.post(`/platform/tenants/${id}/admin-invitation`, body);
      expect([reply.status, reply.body.error.code]).toEqual([409, 'ADMIN_ALREADY_JOINED']);
    });

    it('cannot invite an admin for a self-registered company', async () => {
      const owner = await api.user('self-owner@example.test');
      const id = await createTenant(owner, 'self-owner');
      const body = { adminEmail: 'x@example.test' };
      const reply = await admin.post(`/platform/tenants/${id}/admin-invitation`, body);
      expect(reply.body.error.code).toBe('ADMIN_ALREADY_JOINED');
    });

    it('replaces the invitation and the address before an admin has joined', async () => {
      const { adminEmail, id } = await newCompany();
      const old = api.outbox.tokenFor(adminEmail, 'tenant-invitation');
      const next = `next-${++n}@example.test`;
      const reply = await admin.post<PlatformTenant>(`/platform/tenants/${id}/admin-invitation`, {
        adminEmail: next,
      });
      expect(reply.body.data.adminEmail).toBe(next);
      const client = api.client();
      await client.fetchCsrf();
      const body = { token: old, password: PASSWORD, displayName: 'Old' };
      expect((await client.post('/auth/invitations/accept', body)).status).toBe(400);
      expect((await accept(next)).reply.status).toBe(201);
    });

    it('never ends with two admins when inviting and accepting meet', async () => {
      for (let round = 0; round < 5; round++) {
        const { adminEmail, id } = await newCompany();
        const next = `race-${++n}@example.test`;
        await Promise.all([
          accept(adminEmail),
          admin.post(`/platform/tenants/${id}/admin-invitation`, { adminEmail: next }),
        ]);
        const invited = api.outbox.messages.some((m) => m.to === next);
        if (invited) await accept(next);
        const members = await api.connection.collection('memberships').find().toArray();
        expect(members.filter((m) => String(m.tenantId) === id)).toHaveLength(1);
      }
    });
  });

  describe('no company data through platform routes', () => {
    it('returns basic information only', async () => {
      const list = (await admin.get<object[]>('/platform/tenants?limit=100')).body.data;
      expect(list.length).toBeGreaterThan(3);
      for (const tenant of list) {
        expect(Object.keys(tenant).sort()).toEqual([
          'adminEmail',
          'adminJoined',
          'createdAt',
          'id',
          'name',
          'slug',
          'status',
        ]);
      }
    });

    it('answers no company route', async () => {
      const routes = [
        '',
        '/members',
        '/roles',
        '/permissions',
        '/invitations',
        '/audit-logs',
        '/locations',
        '/employees',
      ];
      for (const path of routes) {
        const reply = await admin.get(`/tenant${path}`);
        expect([path, reply.status]).toEqual([path, 403]);
      }
    });

    it('offers exactly the planned platform routes', async () => {
      const json = await (await fetch(`${await api.app.getUrl()}/api/docs-json`)).json();
      const paths = (json as { paths: Record<string, object> }).paths;
      const found = Object.entries(paths)
        .filter(([path]) => path.startsWith('/api/v1/platform'))
        .flatMap(([path, operations]) =>
          Object.keys(operations).map((m) => `${m} ${path.replace('/api/v1/platform', '')}`),
        );
      expect(found.sort()).toEqual([
        'get /audit-logs',
        'get /settings',
        'get /tenants',
        'post /tenants',
        'post /tenants/{id}/admin-invitation',
        'put /settings',
        'put /tenants/{id}/status',
      ]);
    });
  });

  describe('settings', () => {
    afterEach(() => settings(true));

    it('self-registration off closes registration and company creation, not invitations', async () => {
      const user = await api.user('before-off@example.test');
      await settings(false);
      const client = api.client();
      await client.fetchCsrf();
      expect((await client.get('/auth/registration')).body.data).toEqual({
        selfRegistration: false,
      });
      const account = { email: 'late@example.test', password: PASSWORD, displayName: 'X' };
      const replies = [
        await client.post('/auth/register', account),
        await user.post('/tenants', { name: 'Late', slug: 'late-late' }),
      ];
      for (const reply of replies) expect(reply.body.error.code).toBe('SELF_REGISTRATION_OFF');
      const { adminEmail } = await newCompany();
      expect((await accept(adminEmail)).reply.status).toBe(201);
    });

    it('approval keeps self-created companies unusable until the platform activates them', async () => {
      await settings(true, true);
      const owner = await api.user('waiting@example.test');
      const body = { name: 'Waiting', slug: 'waiting' };
      const tenant = (await owner.post<PlatformTenant>('/tenants', body)).body.data;
      expect(tenant.status).toBe('pending');
      expect((await owner.selectTenant(tenant.id)).status).toBe(404);
      const mine = (await owner.get<PlatformTenant[]>('/tenants')).body.data;
      expect(mine.map(({ status }) => status)).toEqual(['pending']);
      await admin.put(`/platform/tenants/${tenant.id}/status`, { status: 'active' });
      expect((await owner.selectTenant(tenant.id)).status).toBe(200);
    });

    it('validates and audits changes', async () => {
      const bad = await admin.put('/platform/settings', { selfRegistration: 'yes' });
      expect(bad.status).toBe(400);
      await settings(true, true);
      const path = '/platform/audit-logs?action=platform.settings.changed';
      expect((await admin.get<object[]>(path)).body.data.length).toBeGreaterThan(0);
    });
  });
});

describe('a fresh installation', () => {
  it('is closed to self-registration', async () => {
    const api = await createApiContext(false);
    const client = api.client();
    await client.fetchCsrf();
    const body = { email: 'a@example.test', password: PASSWORD, displayName: 'A' };
    const reply = await client.post('/auth/register', body);
    expect([reply.status, reply.body.error.code]).toEqual([403, 'SELF_REGISTRATION_OFF']);
    expect(await api.connection.collection('users').countDocuments()).toBe(0);
    await api.close();
  });
});
