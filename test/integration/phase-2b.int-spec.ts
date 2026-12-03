import { Types } from 'mongoose';
import { locationScopeFor, narrowTo } from '../../src/core/tenancy/location-scope';
import { issueTenantScope } from '../../src/core/tenancy/tenant-scope';
import { phase2b } from '../../src/infrastructure/database/migrations/0002-phase-2b';
import { phase2c } from '../../src/infrastructure/database/migrations/0003-phase-2c';
import { phase2d } from '../../src/infrastructure/database/migrations/0004-phase-2d';
import { phase3a } from '../../src/infrastructure/database/migrations/0005-phase-3a';
import { phase3c } from '../../src/infrastructure/database/migrations/0007-phase-3c';
import { phase3dTo3g } from '../../src/infrastructure/database/migrations/0008-phase-3d-3g';
import { phase4 } from '../../src/infrastructure/database/migrations/0010-phase-4';
import { phase5 } from '../../src/infrastructure/database/migrations/0011-phase-5';
import { TENANT_ROLE_TEMPLATES } from '../../src/modules/access-control/domain/constants/permission-catalog';
import { EmployeeRepository } from '../../src/modules/organization/domain/employee';
import { LocationRepository } from '../../src/modules/organization/domain/location';
import { createDatabaseContext, type DatabaseContext } from '../utils/database-context';

const id = () => new Types.ObjectId().toHexString();

describe('phase 2b persistence', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  describe('location scope', () => {
    const tenant = issueTenantScope(id());
    const [here, there] = [id(), id()];
    const scope = (permissions: string[], local: Record<string, string[]>) =>
      locationScopeFor(
        {
          scope: tenant,
          membershipId: id(),
          isOwner: false,
          permissions: new Set(permissions),
          locations: new Map(Object.entries(local).map(([k, v]) => [k, new Set(v)])),
        },
        'p',
      );
    const details = (locationIds: string[]) => ({
      number: id(),
      name: 'x',
      jobTitle: '',
      phone: '',
      email: '',
      status: 'active' as const,
      locationIds,
    });
    const page = { page: 1, limit: 100, sortBy: 'createdAt', sortOrder: 'asc' } as const;

    it('contains exactly the locations where the permission is held', () => {
      expect(scope(['p'], {}).locationIds).toBe('all');
      expect(scope(['q'], { [here]: ['p'], [there]: ['q'] }).locationIds).toEqual([here]);
    });

    it('narrowing never adds a location and needs a real scope', () => {
      const partly = scope([], { [here]: ['p'] });
      expect(narrowTo(partly, here).locationIds).toEqual([here]);
      expect(narrowTo(partly, there).locationIds).toEqual([]);
      expect(narrowTo(scope(['p'], {}), there).locationIds).toEqual([there]);
      expect(() => narrowTo({ ...partly }, here)).toThrow('location scope');
    });

    it('an empty scope sees and changes nothing', async () => {
      const employees = db.get(EmployeeRepository);
      const row = await employees.create(scope(['p'], {}), details([here]), {});
      const none = scope([], {});
      expect((await employees.page(none, page)).total).toBe(0);
      expect(await employees.findById(none, row.id)).toBeNull();
      expect(await employees.link(none, row.id, id())).toBeNull();
      expect((await db.get(LocationRepository).page(none, page, {})).total).toBe(0);
    });

    it('needs every location of an employee for changes', async () => {
      const employees = db.get(EmployeeRepository);
      const row = await employees.create(scope(['p'], {}), details([here, there]), {});
      const partly = scope([], { [here]: ['p'] });
      expect(await employees.findById(partly, row.id)).not.toBeNull();
      expect(await employees.update(partly, row.id, details([here]), {})).toBeNull();
      const fully = scope([], { [here]: ['p'], [there]: ['p'] });
      expect(await employees.update(fully, row.id, details([here]), {})).not.toBeNull();
    });

    it('refuses to write outside of the scope even when a service forgets to check', async () => {
      const employees = db.get(EmployeeRepository);
      const partly = scope([], { [here]: ['p'] });
      await expect(employees.create(partly, details([there]), {})).rejects.toThrow('outside');
      await expect(employees.create(partly, details([]), {})).rejects.toThrow('outside');
    });

    it.each([
      ['plain', { tenant, locationIds: 'all' }],
      ['copied', { ...scope(['p'], {}) }],
      ['missing', undefined],
    ])('rejects a %s scope', async (_name, forged) => {
      const run = async () => db.get(EmployeeRepository).page(forged as never, page);
      await expect(run).rejects.toThrow(/location scope|undefined/);
      const locations = async () => db.get(LocationRepository).page(forged as never, page, {});
      await expect(locations).rejects.toThrow(/location scope|undefined/);
    });
  });

  describe('migration 0002', () => {
    it('moves existing data to the new form, keeps custom roles and can run again', async () => {
      const c = (name: string) => db.connection.collection(name);
      const tenantId = new Types.ObjectId();
      const [owner, admin, custom] = [1, 2, 3].map(() => new Types.ObjectId());
      const createdAt = new Date('2026-01-01');
      await c('tenants').insertOne({
        _id: tenantId,
        name: 'Old',
        slug: 'old',
        status: 'active',
        createdAt,
      });
      const role = (_id: Types.ObjectId | undefined, key: string, permissions: string[]) => ({
        _id: _id!,
        tenantId,
        key,
        name: key,
        permissions,
      });
      await c('roles').insertMany([
        role(owner, 'tenant-owner', ['tenant.read']),
        role(admin, 'tenant-admin', ['tenant.read']),
        role(custom, 'manager', ['members.read']),
      ]);
      const superAdmin = new Types.ObjectId();
      await c('roles').insertOne({
        _id: superAdmin,
        tenantId: null,
        key: 'super-admin',
        permissions: [],
      });
      const userId = new Types.ObjectId();
      await c('memberships').insertOne({
        tenantId,
        userId,
        roleIds: [owner, custom],
        status: 'active',
      });
      await c('invitations').insertOne({
        tenantId,
        tokenHash: 'old',
        roleIds: [admin],
        status: 'pending',
        email: 'x',
      });
      await c('memberships').createIndex({ tenantId: 1, roleIds: 1, status: 1 });

      for (let run = 0; run < 2; run++) await phase2b.up(db.connection);

      const roles = await c('roles').find({ tenantId }).toArray();
      const keys = roles.map((r) => r.key as string);
      for (const { key } of TENANT_ROLE_TEMPLATES)
        expect(keys.filter((k) => k === key)).toEqual([key]);
      expect(roles.find((r) => r._id.equals(owner))?.key).toBe('company-owner');
      expect(roles.find((r) => r._id.equals(admin))?.permissions).toContain('locations.manage');
      expect(roles.find((r) => r._id.equals(custom))).toMatchObject({
        key: 'manager',
        permissions: ['members.read'],
      });
      expect((await c('roles').findOne({ _id: superAdmin }))?.key).toBe('platform-super-admin');
      const member = await c('memberships').findOne({ userId });
      expect(member?.assignments).toEqual([
        { roleId: owner, locationId: null },
        { roleId: custom, locationId: null },
      ]);
      expect(member).not.toHaveProperty('roleIds');
      const invitation = await c('invitations').findOne({ tokenHash: 'old' });
      expect(invitation?.assignments).toEqual([{ roleId: admin, locationId: null }]);
      const tenant = await c('tenants').findOne({ _id: tenantId });
      expect(tenant).toMatchObject({
        ownerAssignedAt: createdAt,
        adminEmail: '',
        status: 'active',
      });
      const indexes = (await c('memberships').indexes()).map(({ name }) => name);
      expect(indexes).not.toContain('tenantId_1_roleIds_1_status_1');
      expect(indexes).toContain('tenantId_1_assignments.roleId_1_status_1');
    });

    it('together with later migrations, agrees with the templates for new companies', async () => {
      await phase2c.up(db.connection);
      await phase2d.up(db.connection);
      await phase3a.up(db.connection);
      await phase3c.up(db.connection);
      await phase3dTo3g.up(db.connection);
      await phase4.up(db.connection);
      await phase5.up(db.connection);
      const c = db.connection.collection('roles');
      const basic = TENANT_ROLE_TEMPLATES.filter(({ key }) => !key.startsWith('company-'));
      for (const { key, name, permissions } of basic) {
        const row = await c.findOne({ key, tenantId: { $ne: null } });
        expect(row?.name).toBe(name);
        expect([...(row?.permissions as string[])].sort()).toEqual([...permissions].sort());
      }
    });
  });
});
