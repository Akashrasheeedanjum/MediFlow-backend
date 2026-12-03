import { AccessCatalogService } from '../../src/modules/tenancy/application/access-catalog.service';
import { UserRepository } from '../../src/modules/identity/domain/repositories/user.repository';
import { TENANT_ROLE_TEMPLATES } from '../../src/modules/access-control/domain/constants/permission-catalog';
import {
  addTestRoles,
  companyWide,
  createApiContext,
  createTenant,
  type ApiContext,
  type Client,
} from '../utils/api-context';

interface Item {
  id: string;
  key: string;
  userId: string;
  email: string;
  status: string;
  permissions: string[];
}

const list = async (client: Client, path: string) => (await client.get<Item[]>(path)).body.data;
const roleId = async (client: Client, key: string) =>
  (await list(client, '/tenant/roles')).find((role) => role.key === key)!.id;
const memberId = async (client: Client, of: Client) => {
  const me = (await of.get<{ user: { id: string } }>('/auth/me')).body.data.user.id;
  return (await list(client, '/tenant/members')).find(({ userId }) => userId === me)!.id;
};

describe('tenancy and authorization', () => {
  let api: ApiContext;
  let ownerA: Client;
  let ownerB: Client;
  let tenantA: string;
  let tenantB: string;

  beforeAll(async () => {
    api = await createApiContext();
    ownerA = await api.user('owner-a@example.test');
    ownerB = await api.user('owner-b@example.test');
    tenantA = await createTenant(ownerA, 'tenant-a');
    tenantB = await createTenant(ownerB, 'tenant-b');
    await addTestRoles(ownerA);
    await addTestRoles(ownerB);
  });
  afterAll(() => api.close());

  describe('tenant creation', () => {
    it('gives the creator the owner role and all default roles', async () => {
      const keys = (await list(ownerA, '/tenant/roles')).map(({ key }) => key);
      for (const { key } of TENANT_ROLE_TEMPLATES) expect(keys).toContain(key);
      expect(TENANT_ROLE_TEMPLATES).toHaveLength(10);
      const me = (await ownerA.get('/auth/me')).body.data;
      expect(me.tenant).toMatchObject({ tenantId: tenantA, isOwner: true });
    });

    it('needs a verified email', async () => {
      const client = await api.user('unverified@example.test', false);
      const reply = await client.post('/tenants', { name: 'Nope', slug: 'nope-nope' });
      expect(reply.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('leaves nothing behind when the slug is taken', async () => {
      const roles = api.connection.collection('roles');
      const before = await roles.countDocuments();
      const reply = await ownerA.post('/tenants', { name: 'Copy', slug: 'tenant-b' });
      expect([reply.status, reply.body.error.code]).toEqual([409, 'SLUG_TAKEN']);
      expect(await roles.countDocuments()).toBe(before);
    });
  });

  describe('cross-tenant isolation over HTTP', () => {
    it('cannot select a tenant without membership, and cannot tell whether it exists', async () => {
      const real = await ownerA.selectTenant(tenantB);
      const fake = await ownerA.selectTenant('0'.repeat(24));
      expect(real.status).toBe(404);
      expect([fake.status, fake.body.error]).toEqual([real.status, real.body.error]);
      expect((await ownerA.get('/tenant')).body.data.id).toBe(tenantA);
    });

    it.each<[string, Record<string, string>]>([
      ['header', { 'x-tenant-id': 'B' }],
      ['header variant', { tenantid: 'B' }],
    ])('ignores a tenant id in a %s', async (_name, headers) => {
      const [[name]] = Object.entries(headers) as [[string, string]];
      const reply = await ownerA.send('get', '/tenant', undefined, { [name]: tenantB });
      expect(reply.body.data.id).toBe(tenantA);
    });

    it('rejects a tenant id in the query string or body', async () => {
      expect((await ownerA.get(`/tenant/members?tenantId=${tenantB}`)).status).toBe(400);
      const body = { key: 'x-role', name: 'X', permissions: [], tenantId: tenantB };
      expect((await ownerA.post('/tenant/roles', body)).status).toBe(400);
    });

    it('lists only its own records', async () => {
      for (const path of ['members', 'roles', 'invitations', 'audit-logs']) {
        const a = (await list(ownerA, `/tenant/${path}`)).map(({ id }) => id);
        const b = (await list(ownerB, `/tenant/${path}`)).map(({ id }) => id);
        expect(a.filter((entry) => b.includes(entry))).toEqual([]);
      }
    });

    it('cannot change or delete another tenant’s records by id', async () => {
      const roleB = await roleId(ownerB, 'staff');
      const memberB = (await list(ownerB, '/tenant/members'))[0]!.id;
      const invite = await ownerB.post<Item>('/tenant/invitations', {
        email: 'guest-b@example.test',
        assignments: companyWide(roleB),
      });
      const assignments = companyWide(await roleId(ownerA, 'viewer'));
      const replies = [
        await ownerA.put(`/tenant/roles/${roleB}`, { name: 'Hacked', permissions: [] }),
        await ownerA.delete(`/tenant/roles/${roleB}`),
        await ownerA.put(`/tenant/members/${memberB}/roles`, { assignments }),
        await ownerA.delete(`/tenant/members/${memberB}`),
        await ownerA.delete(`/tenant/invitations/${invite.body.data.id}`),
      ];
      expect(replies.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404]);
      expect(await roleId(ownerB, 'staff')).toBe(roleB);
      const invitations = await list(ownerB, '/tenant/invitations');
      expect(invitations.find(({ id }) => id === invite.body.data.id)?.status).toBe('pending');
    });

    it('cannot invite with, or assign, another tenant’s role', async () => {
      const foreign = await roleId(ownerB, 'company-owner');
      const invite = { email: 'mix@example.test', assignments: companyWide(foreign) };
      const reply = await ownerA.post('/tenant/invitations', invite);
      expect(reply.body.error.code).toBe('ROLE_NOT_FOUND');
      const own = (await list(ownerA, '/tenant/members'))[0]!.id;
      const assign = await ownerA.put(`/tenant/members/${own}/roles`, {
        assignments: companyWide(foreign),
      });
      expect(assign.body.error.code).toBe('ROLE_NOT_FOUND');
    });

    it('requires a selected tenant', async () => {
      const client = await api.user('no-tenant@example.test');
      expect((await client.get('/tenant')).body.error.code).toBe('TENANT_REQUIRED');
    });
  });

  describe('switching organizations', () => {
    it('rejects the old access token after a switch', async () => {
      const client = await api.user('switch@example.test');
      const first = await createTenant(client, 'switch-one');
      const staleTab = client.clone();
      const second = await createTenant(client, 'switch-two');
      expect((await client.get('/tenant')).body.data.id).toBe(second);
      const stale = await staleTab.get('/tenant');
      expect([stale.status, stale.body.error.code]).toEqual([401, 'TENANT_CONTEXT_CHANGED']);
      const mine = (await list(client, '/tenants')).map(({ id }) => id).sort();
      expect(mine).toEqual([first, second].sort());
    });

    it('stops a tab that still shows the previous tenant, although tabs share cookies', async () => {
      const browser = await api.user('tabs@example.test');
      const first = await createTenant(browser, 'tabs-one');
      const second = await createTenant(browser, 'tabs-two');
      const body = { key: 'tab-role', name: 'Tab', permissions: [] };
      const send = (tenant: string) =>
        browser.send('post', '/tenant/roles', body, { 'x-expected-tenant': tenant });
      const stale = await send(first);
      expect([stale.status, stale.body.error?.code]).toEqual([409, 'TENANT_MISMATCH']);
      expect((await send('garbage')).status).toBe(409);
      expect((await list(browser, '/tenant/roles')).some(({ key }) => key === 'tab-role')).toBe(
        false,
      );
      expect((await send(second)).status).toBe(201);
    });

    it('never uses the expected tenant to choose one', async () => {
      const headers = { 'x-expected-tenant': tenantB };
      expect((await ownerA.send('get', '/tenant', undefined, headers)).status).toBe(409);
    });

    it('uses the permissions of the selected tenant only', async () => {
      const client = await api.join(ownerA, 'dual@example.test', 'viewer');
      const own = await createTenant(client, 'dual-own');
      expect((await client.get('/tenant/audit-logs')).status).toBe(200);
      await client.selectTenant(tenantA);
      expect((await client.get('/tenant/audit-logs')).status).toBe(403);
      await client.selectTenant(own);
      expect((await client.get('/tenant/audit-logs')).status).toBe(200);
    });

    it('keeps the selected tenant across a refresh, and can leave it', async () => {
      const client = await api.user('keep@example.test');
      const id = await createTenant(client, 'keep-tenant');
      await client.post('/auth/refresh');
      expect((await client.get('/tenant')).body.data.id).toBe(id);
      await client.selectTenant(null);
      expect((await client.get('/tenant')).status).toBe(403);
    });
  });

  describe('roles and permissions', () => {
    it.each([
      ['viewer', [200, 403, 403, 403, 403]],
      ['staff', [200, 200, 403, 403, 403]],
      ['manager', [200, 200, 200, 200, 403]],
      ['company-admin', [200, 200, 200, 200, 200]],
    ])('%s can reach exactly what its role allows', async (key, expected) => {
      const client = await api.join(ownerA, `matrix-${key}@example.test`, key);
      const statuses: number[] = [];
      for (const path of ['', '/members', '/roles', '/invitations', '/audit-logs']) {
        statuses.push((await client.get(`/tenant${path}`)).status);
      }
      expect(statuses).toEqual(expected);
    });

    it('applies a role change to running sessions at once', async () => {
      const staff = await api.join(ownerA, 'live@example.test', 'staff');
      expect((await staff.get('/tenant/members')).status).toBe(200);
      const id = await memberId(ownerA, staff);
      const assignments = companyWide(await roleId(ownerA, 'viewer'));
      await ownerA.put(`/tenant/members/${id}/roles`, { assignments });
      expect((await staff.get('/tenant/members')).status).toBe(403);
    });

    it('lets a tenant edit a role as data', async () => {
      const body = { key: 'auditor', name: 'Auditor', permissions: ['audit.read'] };
      const role = (await ownerA.post<Item>('/tenant/roles', body)).body.data;
      const auditor = await api.join(ownerA, 'auditor@example.test', 'auditor');
      expect((await auditor.get('/tenant/audit-logs')).status).toBe(200);
      expect((await ownerA.delete(`/tenant/roles/${role.id}`)).body.error.code).toBe('ROLE_IN_USE');
      await ownerA.put(`/tenant/roles/${role.id}`, { name: 'Auditor', permissions: [] });
      expect((await auditor.get('/tenant/audit-logs')).status).toBe(403);
    });

    it('never accepts platform or unknown permissions in a tenant role', async () => {
      for (const permission of ['platform.tenants.manage', 'made.up']) {
        const body = { key: 'evil', name: 'Evil', permissions: [permission] };
        expect((await ownerA.post('/tenant/roles', body)).body.error.code).toBe(
          'PERMISSION_UNKNOWN',
        );
      }
    });

    it('locks the owner role', async () => {
      const id = await roleId(ownerA, 'company-owner');
      const update = await ownerA.put(`/tenant/roles/${id}`, { name: 'x', permissions: [] });
      expect(update.body.error.code).toBe('ROLE_LOCKED');
      expect((await ownerA.delete(`/tenant/roles/${id}`)).body.error.code).toBe('ROLE_LOCKED');
    });
  });

  describe('privilege escalation', () => {
    it('an admin cannot create, change or remove owners', async () => {
      const admin = await api.join(ownerA, 'admin-esc@example.test', 'company-admin');
      const ownerRole = await roleId(admin, 'company-owner');
      const viewerRole = await roleId(admin, 'viewer');
      const self = await memberId(admin, admin);
      const owner = await memberId(admin, ownerA);
      const replies = [
        await admin.put(`/tenant/members/${self}/roles`, { assignments: companyWide(ownerRole) }),
        await admin.put(`/tenant/members/${owner}/roles`, { assignments: companyWide(viewerRole) }),
        await admin.delete(`/tenant/members/${owner}`),
        await admin.post('/tenant/invitations', {
          email: 'p@example.test',
          assignments: companyWide(ownerRole),
        }),
      ];
      for (const reply of replies) expect(reply.body.error.code).toBe('PRIVILEGE_EXCEEDED');
    });

    it('a manager cannot invite someone with more access than their own', async () => {
      const manager = await api.join(ownerA, 'manager-esc@example.test', 'manager');
      const assignments = companyWide(await roleId(manager, 'company-admin'));
      const reply = await manager.post('/tenant/invitations', {
        email: 'q@example.test',
        assignments,
      });
      expect(reply.body.error.code).toBe('PRIVILEGE_EXCEEDED');
    });

    it('a role editor cannot grant permissions they do not hold', async () => {
      const permissions = ['roles.read', 'roles.manage', 'tenant.read'];
      await ownerA.post('/tenant/roles', { key: 'role-editor', name: 'Editor', permissions });
      const editor = await api.join(ownerA, 'editor@example.test', 'role-editor');
      const own = await roleId(editor, 'role-editor');
      const admin = await roleId(editor, 'company-admin');
      const replies = [
        await editor.put(`/tenant/roles/${own}`, {
          name: 'Editor',
          permissions: [...permissions, 'members.manage'],
        }),
        await editor.put(`/tenant/roles/${admin}`, { name: 'Admin', permissions: [] }),
        await editor.post('/tenant/roles', {
          key: 'god',
          name: 'God',
          permissions: ['audit.read'],
        }),
      ];
      for (const reply of replies) expect(reply.body.error.code).toBe('PRIVILEGE_EXCEEDED');
    });
  });

  describe('membership', () => {
    it('cuts off a removed member at once, then lets them rejoin by invitation', async () => {
      const email = 'removed@example.test';
      const member = await api.join(ownerA, email, 'staff');
      const id = await memberId(ownerA, member);
      expect((await ownerA.delete(`/tenant/members/${id}`)).status).toBe(200);
      expect((await member.get('/tenant')).status).toBe(403);
      expect((await member.selectTenant(tenantA)).status).toBe(404);
      expect(await list(member, '/tenants')).toEqual([]);

      const assignments = companyWide(await roleId(ownerA, 'viewer'));
      await ownerA.post('/tenant/invitations', { email, assignments });
      const token = api.outbox.tokenFor(email, 'tenant-invitation');
      expect(api.outbox.messages.at(-1)).toMatchObject({ to: email, expiresAt: expect.any(Date) });
      expect((await member.post('/tenants/invitations/accept', { token })).status).toBe(200);
      expect((await member.selectTenant(tenantA)).status).toBe(200);
      expect((await member.get('/tenant/members')).status).toBe(403);
    });

    it('keeps the last owner', async () => {
      const id = await memberId(ownerB, ownerB);
      const assignments = companyWide(await roleId(ownerB, 'viewer'));
      const demote = await ownerB.put(`/tenant/members/${id}/roles`, { assignments });
      expect(demote.body.error.code).toBe('LAST_OWNER');
      expect((await ownerB.delete(`/tenant/members/${id}`)).body.error.code).toBe('LAST_OWNER');
    });

    it('keeps one owner when two owners remove each other at the same time', async () => {
      for (let round = 0; round < 5; round++) {
        const first = await api.user(`race-${round}-a@example.test`);
        const tenantId = await createTenant(first, `race-tenant-${round}`);
        await addTestRoles(first);
        const second = await api.join(first, `race-${round}-b@example.test`, 'company-owner');
        const [a, b] = [await memberId(first, first), await memberId(first, second)];
        await Promise.all([
          first.delete(`/tenant/members/${b}`),
          second.delete(`/tenant/members/${a}`),
        ]);
        const owners = await api.connection
          .collection('memberships')
          .find({ status: 'active' })
          .toArray();
        const left = owners.filter((row) => String(row.tenantId) === tenantId);
        expect(left).toHaveLength(1);
      }
    });

    it('paginates and filters members inside the tenant', async () => {
      const reply = await ownerA.get('/tenant/members?page=1&limit=2&status=active&sortOrder=asc');
      expect(reply.body.data).toHaveLength(2);
      expect(reply.body.meta.pagination).toMatchObject({ page: 1, limit: 2 });
      expect((await ownerA.get('/tenant/members?limit=1000')).status).toBe(400);
      expect((await ownerA.get('/tenant/members?sortBy=passwordHash')).status).toBe(400);
    });
  });

  describe('invitations', () => {
    const invite = async (email: string) => {
      const assignments = companyWide(await roleId(ownerA, 'viewer'));
      const reply = await ownerA.post<Item>('/tenant/invitations', { email, assignments });
      return { id: reply.body.data.id, token: api.outbox.tokenFor(email, 'tenant-invitation') };
    };

    it('works only for the invited address', async () => {
      const { token } = await invite('invitee@example.test');
      const thief = await api.user('thief@example.test');
      const reply = await thief.post('/tenants/invitations/accept', { token });
      expect(reply.body.error.code).toBe('INVITATION_INVALID');
    });

    it('needs a verified email', async () => {
      const { token } = await invite('unv-invitee@example.test');
      const client = await api.user('unv-invitee@example.test', false);
      expect((await client.post('/tenants/invitations/accept', { token })).status).toBe(400);
    });

    it('works once, even when used concurrently', async () => {
      const { token } = await invite('once@example.test');
      const client = await api.user('once@example.test');
      const replies = await Promise.all(
        [1, 2, 3].map(() => client.post('/tenants/invitations/accept', { token })),
      );
      expect(replies.filter(({ status }) => status === 200)).toHaveLength(1);
    });

    it('stops working when revoked, replaced or expired', async () => {
      const client = await api.user('stale@example.test');
      const accept = async (token: string) =>
        (await client.post('/tenants/invitations/accept', { token })).status;
      const first = await invite('stale@example.test');
      const second = await invite('stale@example.test');
      expect(await accept(first.token)).toBe(400);
      await ownerA.delete(`/tenant/invitations/${second.id}`);
      expect(await accept(second.token)).toBe(400);
      const third = await invite('stale@example.test');
      await api.connection
        .collection('invitations')
        .updateMany({ email: 'stale@example.test' }, { $set: { expiresAt: new Date(0) } });
      expect(await accept(third.token)).toBe(400);
    });

    it('never returns the token from the API', async () => {
      const { token } = await invite('hidden@example.test');
      const body = JSON.stringify((await ownerA.get('/tenant/invitations?limit=100')).body);
      expect(body).not.toContain(token);
      expect(body).not.toContain('tokenHash');
    });
  });

  describe('platform administration', () => {
    let admin: Client;
    beforeAll(async () => {
      const email = 'root@example.test';
      admin = await api.user(email);
      const role = await api.app.get(AccessCatalogService).ensureSuperAdminRole();
      const users = api.app.get<UserRepository>(UserRepository, { strict: false });
      await users.addPlatformRole((await users.findByEmail(email))!.id, role.id);
    });

    it('closes platform routes to tenant owners', async () => {
      for (const path of ['/platform/tenants', '/platform/audit-logs']) {
        expect((await ownerA.get(path)).status).toBe(403);
      }
      const suspend = await ownerA.put(`/platform/tenants/${tenantB}/status`, {
        status: 'suspended',
      });
      expect(suspend.status).toBe(403);
    });

    it('lists tenants, but gives a Super Admin no access to tenant data', async () => {
      expect((await admin.get('/platform/tenants')).status).toBe(200);
      expect((await admin.selectTenant(tenantA)).status).toBe(404);
      expect((await admin.get('/tenant/members')).body.error.code).toBe('TENANT_REQUIRED');
    });

    it('shows only platform records in the platform audit log', async () => {
      const ids = (await list(admin, '/platform/audit-logs?limit=100')).map(({ id }) => id);
      const tenantIds = (await list(ownerA, '/tenant/audit-logs?limit=100')).map(({ id }) => id);
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.filter((id) => tenantIds.includes(id))).toEqual([]);
    });

    it('suspends a tenant for running sessions at once, and reactivates it', async () => {
      const owner = await api.user('suspended@example.test');
      const id = await createTenant(owner, 'suspended-tenant');
      await admin.put(`/platform/tenants/${id}/status`, { status: 'suspended' });
      expect((await owner.get('/tenant')).status).toBe(403);
      expect((await owner.selectTenant(id)).status).toBe(404);
      await admin.put(`/platform/tenants/${id}/status`, { status: 'active' });
      expect((await owner.get('/tenant')).status).toBe(200);
    });
  });

  it('writes audit records without secrets', async () => {
    const dump = JSON.stringify(await api.connection.collection('audit_logs').find().toArray());
    expect(dump).toContain('member.removed');
    expect(dump).not.toMatch(/argon2|eyJ|correct horse/);
  });
});
