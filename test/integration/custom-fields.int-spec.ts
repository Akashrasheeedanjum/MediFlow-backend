import { Types } from 'mongoose';
import { DomainError } from '../../src/core/contracts/domain-error';
import { TransactionRunner } from '../../src/core/contracts/transaction-runner';
import type { TenantActor } from '../../src/core/tenancy/actor';
import { locationScopeFor } from '../../src/core/tenancy/location-scope';
import { issueTenantScope, type TenantScope } from '../../src/core/tenancy/tenant-scope';
import { phase2d } from '../../src/infrastructure/database/migrations/0004-phase-2d';
import { migrations } from '../../src/infrastructure/database/migrations/migrations';
import { TENANT_PERMISSIONS } from '../../src/modules/access-control/domain/constants/permission-catalog';
import { CustomFieldValuesService } from '../../src/modules/custom-fields/application/custom-field-values.service';
import { CustomFieldService } from '../../src/modules/custom-fields/application/custom-field.service';
import { LIMITS } from '../../src/modules/custom-fields/domain/catalog';
import { CustomFieldRepository } from '../../src/modules/custom-fields/domain/definition';
import { DecimalValue } from '../../src/modules/custom-fields/domain/values';
import { EmployeeService } from '../../src/modules/organization/application/employee.service';
import { LocationService } from '../../src/modules/organization/application/location.service';
import { createDatabaseContext, type DatabaseContext } from '../utils/database-context';

const id = () => new Types.ObjectId().toHexString();

const actorOf = (scope: TenantScope): TenantActor => ({
  userId: id(),
  email: 'owner@example.test',
  emailVerified: true,
  isPlatformUser: false,
  requestId: 'test',
  ip: '127.0.0.1',
  tenant: {
    scope,
    membershipId: id(),
    isOwner: true,
    permissions: new Set(TENANT_PERMISSIONS),
    locations: new Map(),
  },
});

const failureOf = async (work: Promise<unknown>) => {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof DomainError ? error.code : String(error);
  }
};

describe('custom fields persistence', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  const service = () => db.get(CustomFieldService);
  const text = (key: string, entity: 'employee' | 'location' = 'employee', required = false) => ({
    entity,
    key,
    type: 'text' as const,
    label: key,
    required,
  });

  describe('definitions', () => {
    it('has keys unique per company and entity, and inactive keys stay taken', async () => {
      const scope = issueTenantScope(id());
      const actor = actorOf(scope);
      const first = await service().create(actor, text('shelf'));
      expect(await failureOf(service().create(actor, text('shelf')))).toBe(
        'CUSTOM_FIELD_KEY_TAKEN',
      );
      await service().setStatus(actor, first.id, 'inactive');
      expect(await failureOf(service().create(actor, text('shelf')))).toBe(
        'CUSTOM_FIELD_KEY_TAKEN',
      );
      await expect(service().create(actor, text('shelf', 'location'))).resolves.toBeTruthy();
      const other = actorOf(issueTenantScope(id()));
      await expect(service().create(other, text('shelf'))).resolves.toBeTruthy();
    });

    it('the database refuses a duplicate key even when a service forgets to check', async () => {
      const model = db.connection.model('CustomFieldDefinition');
      const base = {
        tenantId: new Types.ObjectId(),
        entity: 'employee',
        key: 'dup',
        type: 'text',
        label: 'x',
        order: 1,
      };
      await model.create(base);
      await expect(model.create({ ...base, type: 'number', order: 2 })).rejects.toThrow(
        /duplicate key/,
      );
    });

    it('gives one key to exactly one of several parallel creations', async () => {
      const actor = actorOf(issueTenantScope(id()));
      const results = await Promise.all(
        Array.from({ length: 6 }, () => failureOf(service().create(actor, text('race')))),
      );
      expect(results.filter((code) => code === null)).toHaveLength(1);
      expect(results.filter((code) => code === 'CUSTOM_FIELD_KEY_TAKEN')).toHaveLength(5);
      const list = await service().list(actor.tenant.scope, { entity: 'employee' });
      expect(list.map(({ key, order }) => [key, order])).toEqual([['race', 1]]);
    });

    it('keeps the limit per entity, also under parallel creations', async () => {
      const actor = actorOf(issueTenantScope(id()));
      for (let i = 0; i < LIMITS.fieldsPerEntity - 3; i++) {
        await service().create(actor, text(`f${i}`));
      }
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) => failureOf(service().create(actor, text(`p${i}`)))),
      );
      expect(results.filter((code) => code === null)).toHaveLength(3);
      expect(results.filter((code) => code === 'CUSTOM_FIELD_LIMIT')).toHaveLength(3);
      const list = await service().list(actor.tenant.scope, { entity: 'employee' });
      expect(list).toHaveLength(LIMITS.fieldsPerEntity);
      await expect(service().create(actor, text('other', 'location'))).resolves.toBeTruthy();
    }, 60_000);

    it('never changes key, entity or type through an update', async () => {
      const actor = actorOf(issueTenantScope(id()));
      const field = await service().create(actor, text('fixed'));
      const sneaky = { label: 'Renamed', key: 'other', type: 'number', entity: 'location' };
      const updated = await service().update(actor, field.id, sneaky);
      expect(updated).toMatchObject({ key: 'fixed', type: 'text', entity: 'employee' });
      const model = db.connection.model('CustomFieldDefinition');
      const tenantId = new Types.ObjectId(actor.tenant.scope.tenantId);
      // The schema either skips or refuses immutable paths; both keep the stored values.
      await model
        .updateOne(
          { tenantId, _id: new Types.ObjectId(field.id) },
          { $set: { key: 'forced', type: 'number', entity: 'location' } },
        )
        .catch(() => undefined);
      const stored = await service().get(actor.tenant.scope, field.id);
      expect(stored).toMatchObject({ key: 'fixed', type: 'text', entity: 'employee' });
    });

    it('reorders all fields of an entity at once, or none', async () => {
      const actor = actorOf(issueTenantScope(id()));
      const [a, b, c] = [
        await service().create(actor, text('a')),
        await service().create(actor, text('b')),
        await service().create(actor, text('c')),
      ];
      const order = await service().reorder(actor, 'employee', [c.id, a.id, b.id]);
      expect(order.map(({ key, order: position }) => `${key}${position}`)).toEqual([
        'c1',
        'a2',
        'b3',
      ]);
      for (const ids of [
        [c.id, a.id],
        [c.id, a.id, a.id],
        [c.id, a.id, id()],
      ]) {
        expect(await failureOf(service().reorder(actor, 'employee', ids))).toBe(
          'CUSTOM_FIELD_ORDER_INVALID',
        );
      }
      const added = await service().create(actor, text('d'));
      expect(added.order).toBe(4);
    });

    it('only creates fields for entities whose module stores the values', async () => {
      const actor = actorOf(issueTenantScope(id()));
      const supplier = { ...text('batch'), entity: 'supplier' as never };
      expect(await failureOf(service().create(actor, supplier))).toBe(
        'CUSTOM_FIELD_ENTITY_UNAVAILABLE',
      );
    });

    it('stores rules, options and the default in their normal form', async () => {
      const actor = actorOf(issueTenantScope(id()));
      const created = await service().create(actor, {
        entity: 'location',
        key: 'area',
        type: 'decimal',
        label: 'Area',
        validation: { scale: 1, min: '0' },
        defaultValue: '12',
      });
      const stored = await db.get(CustomFieldRepository).findById(actor.tenant.scope, created.id);
      expect(stored).toMatchObject({ validation: { scale: 1, min: '0.0' }, defaultValue: '12.0' });
    });
  });

  describe('values on employees and locations', () => {
    const scope = issueTenantScope(id());
    const actor = actorOf(scope);
    let locationId = '';
    const employee = (number: string, customFields?: unknown) => ({
      number,
      name: 'Sara',
      jobTitle: '',
      phone: '',
      email: '',
      status: 'active' as const,
      locationIds: [locationId],
      ...(customFields === undefined ? {} : { customFields }),
    });
    const place = (code: string, customFields?: unknown) => ({
      type: 'branch' as const,
      code,
      name: `Branch ${code}`,
      phone: '',
      email: '',
      address: '',
      city: '',
      openingHours: [],
      ...(customFields === undefined ? {} : { customFields }),
    });

    beforeAll(async () => {
      locationId = (await db.get(LocationService).create(actor, place('MAIN'))).id;
    });

    it('stores decimals as Decimal128 and dates as dates, and reads them back', async () => {
      await service().create(actor, {
        entity: 'employee',
        key: 'rate',
        type: 'decimal',
        label: 'Rate',
        validation: { scale: 4 },
      });
      await service().create(actor, {
        entity: 'employee',
        key: 'since',
        type: 'date_time',
        label: 'Since',
      });
      const saved = await db
        .get(EmployeeService)
        .create(actor, employee('E1', { rate: '0.1', since: '2024-01-02T03:04:05+05:00' }));
      expect(saved.customFields).toEqual({
        rate: new DecimalValue('0.1000'),
        since: new Date('2024-01-01T22:04:05.000Z'),
      });
      const raw = await db.connection.collection('employees').findOne({ number: 'E1' });
      expect(raw!.customFields.rate).toBeInstanceOf(Types.Decimal128);
      expect(raw!.customFields.rate.toString()).toBe('0.1000');
      expect(raw!.customFields.since).toBeInstanceOf(Date);
    });

    it('keeps records saved before custom fields existed untouched until they are edited', async () => {
      const rows = db.connection.collection('employees');
      const _id = new Types.ObjectId();
      await rows.insertOne({
        _id,
        tenantId: new Types.ObjectId(scope.tenantId),
        number: 'OLD',
        name: 'Old',
        jobTitle: '',
        phone: '',
        email: '',
        locationIds: [new Types.ObjectId(locationId)],
        status: 'active',
      });
      const read = await db.get(EmployeeService).get(actor.tenant, _id.toHexString());
      expect(read.customFields).toEqual({});
      expect((await rows.findOne({ _id }))!.customFields).toBeUndefined();
    });

    it('rolls back the record when its values are invalid', async () => {
      const failure = await failureOf(
        db.get(EmployeeService).create(actor, employee('E2', { rate: 'abc' })),
      );
      expect(failure).toBe('CUSTOM_FIELD_VALUES_INVALID');
      expect(await db.connection.collection('employees').findOne({ number: 'E2' })).toBeNull();
    });

    it('a required field added later is needed at the next edit, not at status changes', async () => {
      const location = await db.get(LocationService).create(actor, place('NORTH'));
      const field = await service().create(actor, text('manager', 'location', true));
      const status = await db.get(LocationService).setStatus(actor, location.id, 'inactive');
      expect(status.status).toBe('inactive');
      await db.get(LocationService).setStatus(actor, location.id, 'active');
      const edit = (customFields?: unknown) =>
        db.get(LocationService).update(actor, location.id, { ...place('NORTH'), customFields });
      expect(await failureOf(edit())).toBe('CUSTOM_FIELD_VALUES_INVALID');
      expect((await edit({ manager: 'Ali' })).customFields).toEqual({ manager: 'Ali' });
      await service().setStatus(actor, field.id, 'inactive');
      const later = await edit();
      expect(later.customFields).toEqual({ manager: 'Ali' });
    });

    it('values service refuses entities that are not available', async () => {
      await expect(
        db.get(CustomFieldValuesService).prepare(scope, 'supplier', {}, null),
      ).rejects.toThrow('not available');
    });

    it('reads definitions of its own company only', async () => {
      const other = actorOf(issueTenantScope(id()));
      await service().create(other, text('secret'));
      const failure = await failureOf(
        db.get(EmployeeService).create(actor, employee('E3', { secret: 'x' })),
      );
      expect(failure).toBe('CUSTOM_FIELD_VALUES_INVALID');
    });

    it('checks values against the definitions of their own entity only', async () => {
      await service().create(actor, text('location_only', 'location', true));
      const failure = await failureOf(
        db.get(EmployeeService).create(actor, employee('E6', { location_only: 'x' })),
      );
      expect(failure).toBe('CUSTOM_FIELD_VALUES_INVALID');
      const saved = await db.get(EmployeeService).create(actor, employee('E7', {}));
      expect(saved.customFields).toEqual({});
    });

    it('merges concurrent edits of different fields without losing one', async () => {
      await service().create(actor, text('note_a'));
      await service().create(actor, text('note_b'));
      const created = await db.get(EmployeeService).create(actor, employee('E4', {}));
      const edit = (customFields: unknown) =>
        db.get(EmployeeService).update(actor, created.id, employee('E4', customFields));
      await Promise.all([edit({ note_a: 'A' }), edit({ note_b: 'B' })]);
      const read = await db.get(EmployeeService).get(actor.tenant, created.id);
      expect(read.customFields).toMatchObject({ note_a: 'A', note_b: 'B' });
    });

    it('branch scope still limits who can edit an employee with custom fields', async () => {
      const scoped = {
        ...actor,
        tenant: {
          ...actor.tenant,
          permissions: new Set<string>(),
          locations: new Map([[id(), new Set(['employees.manage'])]]),
        },
      };
      expect(locationScopeFor(scoped.tenant, 'employees.manage').locationIds).not.toBe('all');
      const created = await db.get(EmployeeService).create(actor, employee('E5', {}));
      const failure = await failureOf(
        db.get(EmployeeService).update(scoped, created.id, employee('E5', { note_a: 'x' })),
      );
      expect(failure).not.toBeNull();
      const read = await db.get(EmployeeService).get(actor.tenant, created.id);
      expect(read.customFields).toEqual({});
    });
  });

  describe('migration 0004', () => {
    it('follows migration 0003', () => {
      const ids = migrations.map(({ id }) => id);
      expect(ids.indexOf('0004-phase-2d')).toBe(ids.indexOf('0003-phase-2c') + 1);
    });

    it('gives the starting roles the new permissions, keeps custom roles and can run again', async () => {
      const roles = db.connection.collection('roles');
      const tenantId = new Types.ObjectId();
      const role = (key: string, permissions: string[]) => ({
        _id: new Types.ObjectId(),
        tenantId,
        key,
        name: key,
        permissions,
      });
      await roles.insertMany([
        role('company-admin', ['tenant.read']),
        role('cashier', ['tenant.read', 'settings.read']),
        role('my-role', ['tenant.read']),
        { ...role('platform-super-admin', []), tenantId: null },
      ]);
      await phase2d.up(db.connection);
      await phase2d.up(db.connection);
      const byKey = async (key: string) =>
        (await roles.findOne({ key, tenantId: key.startsWith('platform') ? null : tenantId }))!
          .permissions as string[];
      expect(await byKey('company-admin')).toEqual([
        'tenant.read',
        'customFields.read',
        'customFields.manage',
      ]);
      expect(await byKey('cashier')).toEqual(['tenant.read', 'settings.read', 'customFields.read']);
      expect(await byKey('my-role')).toEqual(['tenant.read']);
      expect(await byKey('platform-super-admin')).toEqual([]);
    });

    it('leaves employees and locations as they are', async () => {
      const rows = db.connection.collection('locations');
      const _id = new Types.ObjectId();
      const before = {
        _id,
        tenantId: new Types.ObjectId(),
        type: 'branch',
        code: 'KEEP',
        name: 'Keep',
        status: 'active',
      };
      await rows.insertOne(before);
      await phase2d.up(db.connection);
      expect(await rows.findOne({ _id })).toEqual(before);
    });

    it('creates the unique index on company, entity and key', async () => {
      const indexes = await db.connection.collection('custom_field_definitions').indexes();
      expect(indexes).toContainEqual(
        expect.objectContaining({ key: { tenantId: 1, entity: 1, key: 1 }, unique: true }),
      );
    });
  });

  it('values are prepared inside the caller transaction', async () => {
    const scope = issueTenantScope(id());
    const run = db.get(TransactionRunner);
    const prepared = await run.run(() =>
      db.get(CustomFieldValuesService).prepare(scope, 'employee', {}, null),
    );
    expect(prepared).toEqual({});
  });
});
