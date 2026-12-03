import { Types } from 'mongoose';
import { DatabaseHealth } from '../../src/core/contracts/database-health';
import { TransactionRunner } from '../../src/core/contracts/transaction-runner';
import { issueTenantScope } from '../../src/core/tenancy/tenant-scope';
import { MigrationRunner } from '../../src/infrastructure/database/migrations/migration-runner';
import { TenantMembershipRepository } from '../../src/modules/access-control/domain/repositories/membership.repository';
import { TenantRoleRepository } from '../../src/modules/access-control/domain/repositories/role.repository';
import { UserRepository } from '../../src/modules/identity/domain/repositories/user.repository';
import { TenantRepository } from '../../src/modules/tenancy/domain/repositories/tenant.repository';
import { createDatabaseContext, type DatabaseContext } from '../utils/database-context';

const id = () => new Types.ObjectId().toHexString();

describe('database', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  const newUser = (email: string) =>
    db.get(UserRepository).create({ email, displayName: 'Test', passwordHash: 'hash' });

  it('connects and reports healthy', async () => {
    expect(await db.get(DatabaseHealth).isHealthy()).toBe(true);
  });

  it('creates exactly the planned collections', async () => {
    const collections = await db.connection.db!.listCollections().toArray();
    expect(collections.map(({ name }) => name).sort()).toEqual([
      'audit_logs',
      'batches',
      'brands',
      'categories',
      'company_settings',
      'custom_field_counters',
      'custom_field_definitions',
      'customers',
      'document_counters',
      'document_series',
      'employees',
      'goods_receipts',
      'invitations',
      'locations',
      'memberships',
      'permissions',
      'platform_settings',
      'product_codes',
      'product_import_rows',
      'product_imports',
      'products',
      'purchase_orders',
      'purchase_returns',
      'refresh_sessions',
      'roles',
      'sale_returns',
      'sales',
      'schema_migrations',
      'stock_adjustments',
      'stock_balances',
      'stock_location_guards',
      'stock_movements',
      'stock_reorder_levels',
      'stock_transfers',
      'supplier_invoices',
      'suppliers',
      'tax_classes',
      'tenants',
      'units',
      'users',
    ]);
  });

  it('runs each migration once', async () => {
    expect(await db.get(MigrationRunner).run()).toEqual([]);
  });

  it('rolls back every write when a transaction fails', async () => {
    const email = 'rollback@example.test';
    const work = db.get(TransactionRunner).run(async () => {
      await newUser(email);
      await db.get(TenantRepository).create({
        name: 'Rollback',
        slug: 'rollback',
        status: 'active',
        adminEmail: '',
        ownerAssignedAt: null,
      });
      throw new Error('abort');
    });
    await expect(work).rejects.toThrow('abort');
    expect(await db.get(UserRepository).findByEmail(email)).toBeNull();
    expect(await db.connection.collection('tenants').countDocuments({ slug: 'rollback' })).toBe(0);
  });

  it('commits a successful transaction and returns its result', async () => {
    const user = await db.get(TransactionRunner).run(() => newUser('commit@example.test'));
    expect(await db.get(UserRepository).findById(user!.id)).not.toBeNull();
  });

  it('treats emails case-insensitively and enforces uniqueness', async () => {
    expect(await newUser('Case@Example.test')).not.toBeNull();
    expect(await newUser('case@example.TEST')).toBeNull();
  });

  it('never returns the password hash from ordinary lookups', async () => {
    const user = await newUser('nohash@example.test');
    expect(JSON.stringify(user)).not.toContain('hash"');
    const found = await db.get(UserRepository).findById(user!.id);
    expect(found).not.toHaveProperty('passwordHash');
  });

  it('keeps role keys unique per tenant, not globally', async () => {
    const roles = db.get(TenantRoleRepository);
    const [a, b] = [issueTenantScope(id()), issueTenantScope(id())];
    const input = { key: 'nurse', name: 'Nurse', permissions: [] };
    await roles.create(a, input);
    await roles.create(b, input);
    await expect(roles.create(a, input)).rejects.toMatchObject({ code: 'ROLE_EXISTS' });
  });

  it('keeps one membership per user and tenant, and lets a user join several tenants', async () => {
    const memberships = db.get(TenantMembershipRepository);
    const [a, b, userId] = [issueTenantScope(id()), issueTenantScope(id()), id()];
    const first = await memberships.activate(a, userId, [{ roleId: id(), locationId: null }]);
    const again = await memberships.activate(a, userId, [{ roleId: id(), locationId: null }]);
    const other = await memberships.activate(b, userId, [{ roleId: id(), locationId: null }]);
    expect(again.id).toBe(first.id);
    expect(other.id).not.toBe(first.id);
  });

  it('paginates without overlap', async () => {
    const memberships = db.get(TenantMembershipRepository);
    const scope = issueTenantScope(id());
    for (let i = 0; i < 5; i++) await memberships.activate(scope, id(), []);
    const page = (n: number) =>
      memberships.page(scope, { page: n, limit: 2, sortBy: 'createdAt', sortOrder: 'asc' });
    const pages = [await page(1), await page(2), await page(3)];
    const ids = pages.flatMap(({ items }) => items.map((item) => item.id));
    expect(pages[0]!.total).toBe(5);
    expect(new Set(ids).size).toBe(5);
  });

  it('rejects unknown filter fields instead of widening the query', async () => {
    await expect(db.connection.model('User').find({ nope: 1 })).rejects.toThrow();
  });
});
