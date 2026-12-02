import { Types } from 'mongoose';
import { issueTenantScope } from '../../src/core/tenancy/tenant-scope';
import { AuditLog } from '../../src/modules/audit/domain/audit-log';
import { TenantMembershipRepository } from '../../src/modules/access-control/domain/repositories/membership.repository';
import {
  PlatformRoleRepository,
  TenantRoleRepository,
} from '../../src/modules/access-control/domain/repositories/role.repository';
import { TransactionRunner } from '../../src/core/contracts/transaction-runner';
import { DocumentNumberService } from '../../src/modules/settings/application/document-number.service';
import { CompanySettingsRepository } from '../../src/modules/settings/domain/company-settings';
import { DocumentSeriesRepository } from '../../src/modules/settings/domain/document-number';
import { TaxClassRepository } from '../../src/modules/settings/domain/tax';
import { CustomFieldRepository } from '../../src/modules/custom-fields/domain/definition';
import { InvitationRepository } from '../../src/modules/tenancy/domain/repositories/tenant.repository';
import { createDatabaseContext, type DatabaseContext } from '../utils/database-context';

const id = () => new Types.ObjectId().toHexString();
const page = { page: 1, limit: 100, sortBy: 'createdAt', sortOrder: 'asc' } as const;

describe('tenant isolation in the data layer', () => {
  let db: DatabaseContext;
  const a = issueTenantScope(id());
  const b = issueTenantScope(id());

  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  const roles = () => db.get(TenantRoleRepository);
  const members = () => db.get(TenantMembershipRepository);
  const invitations = () => db.get(InvitationRepository);
  const audit = () => db.get(AuditLog);
  const newRole = (key: string) => roles().create(a, { key, name: key, permissions: ['x'] });

  describe('repositories', () => {
    it('cannot read, list, update or delete another tenant’s roles', async () => {
      const role = await newRole('secret');
      expect(await roles().findById(b, role.id)).toBeNull();
      expect(await roles().findByIds(b, [role.id])).toEqual([]);
      expect(await roles().findByKey(b, 'secret')).toBeNull();
      expect(await roles().list(b)).toEqual([]);
      expect(await roles().update(b, role.id, { name: 'hacked', permissions: [] })).toBeNull();
      expect(await roles().delete(b, role.id)).toBe(false);
      expect(await roles().findById(a, role.id)).toEqual(role);
    });

    it('cannot read or change another tenant’s memberships', async () => {
      const member = await members().activate(a, id(), [{ roleId: id(), locationId: null }]);
      expect(await members().findById(b, member.id)).toBeNull();
      expect(await members().findByUser(b, member.userId)).toBeNull();
      expect((await members().page(b, page)).total).toBe(0);
      expect(await members().setAssignments(b, member.id, [])).toBeNull();
      expect(await members().revoke(b, member.id)).toBe(false);
      expect(await members().countActiveWithRole(b, member.assignments[0]!.roleId)).toBe(0);
      expect(await members().findById(a, member.id)).toEqual(member);
    });

    it('cannot read or close another tenant’s invitations', async () => {
      const invitation = await invitations().replacePending(a, {
        email: 'x@example.test',
        assignments: [],
        tokenHash: id(),
        expiresAt: new Date(Date.now() + 60_000),
        invitedBy: id(),
      });
      expect((await invitations().page(b, page)).total).toBe(0);
      expect(await invitations().close(b, invitation.id, 'revoked')).toBe(false);
      expect((await invitations().page(a, page)).items[0]?.status).toBe('pending');
    });

    it('separates audit logs by tenant and from the platform', async () => {
      const entry = {
        action: 'test',
        actorId: id(),
        targetType: 't',
        targetId: null,
        requestId: '',
        ip: '',
      };
      await audit().recordTenant(a, entry);
      await audit().recordPlatform(entry);
      expect((await audit().pageTenant(a, page)).total).toBe(1);
      expect((await audit().pageTenant(b, page)).total).toBe(0);
      expect((await audit().pagePlatform(page)).total).toBe(1);
    });

    it('cannot read or change another tenant’s settings', async () => {
      const settings = db.get(CompanySettingsRepository);
      const chosen = {
        currency: 'PKR',
        timeZone: 'Asia/Karachi',
        pricesIncludeTax: true,
        taxRounding: 'document' as const,
        expiryWindows: [120, 30],
      };
      await settings.save(a, chosen);
      expect((await settings.get(b)).currency).toBeNull();
      await settings.save(b, { ...chosen, currency: 'EUR' });
      expect(await settings.get(a)).toEqual({ ...chosen, currencyLocked: false });
    });

    it('cannot read or change another tenant’s tax classes', async () => {
      const taxes = db.get(TaxClassRepository);
      const own = await taxes.create(a, { code: 'GST', name: 'GST', rate: 1_700 });
      expect(await taxes.findById(b, own.id)).toBeNull();
      expect(await taxes.list(b)).toEqual([]);
      expect(await taxes.update(b, own.id, { name: 'hacked', rate: 0 })).toBeNull();
      expect(await taxes.setStatus(b, own.id, 'inactive')).toBeNull();
      const run = db.get(TransactionRunner);
      expect(await run.run(() => taxes.makeDefault(b, own.id))).toBeNull();
      expect(await taxes.findById(a, own.id)).toEqual(own);
    });

    it('keeps number formats and counters per tenant', async () => {
      const series = db.get(DocumentSeriesRepository);
      await series.save(a, { type: 'order', prefix: 'AORD', padding: 4, perLocation: false });
      expect(await series.list(b)).toEqual([]);
      const run = db.get(TransactionRunner);
      const next = (scope: typeof a) =>
        run.run(() => db.get(DocumentNumberService).next(scope, 'order', null));
      expect(await next(a)).toBe('AORD-0001');
      expect(await next(b)).toBe('ORD-000001');
    });

    it('cannot read, change, deactivate or reorder another tenant’s custom fields', async () => {
      const fields = db.get(CustomFieldRepository);
      const details = {
        label: 'Shelf',
        description: '',
        placeholder: '',
        required: false,
        validation: {},
        options: [],
        defaultValue: null,
      };
      const own = await fields.create(a, {
        entity: 'employee',
        key: 'shelf',
        type: 'text',
        order: 1,
        ...details,
      });
      expect(await fields.findById(b, own.id)).toBeNull();
      expect(await fields.list(b, {})).toEqual([]);
      expect(await fields.update(b, own.id, { ...details, label: 'hacked' })).toBeNull();
      expect(await fields.setStatus(b, own.id, 'inactive')).toBeNull();
      await fields.setOrder(b, own.id, 99);
      expect(await fields.findById(a, own.id)).toEqual(own);
      const run = db.get(TransactionRunner);
      expect(await run.run(() => fields.claimPosition(b, 'employee'))).toBe(1);
      const same = await fields.create(b, {
        entity: 'employee',
        key: 'shelf',
        type: 'text',
        order: 1,
        ...details,
      });
      expect(same.id).not.toBe(own.id);
    });

    it('keeps tenant roles out of platform role lookups', async () => {
      const role = await newRole('not-platform');
      expect(await db.get(PlatformRoleRepository).findByIds([role.id])).toEqual([]);
    });

    it.each([
      ['a plain object', { tenantId: id() }],
      ['a copied scope', { ...a }],
      ['undefined', undefined],
      ['a string', id()],
    ])('rejects %s as a scope', async (_name, forged) => {
      await expect(async () => roles().list(forged as never)).rejects.toThrow('verified');
    });

    it('refuses to issue a scope for a malformed id', () => {
      expect(() => issueTenantScope({ $ne: null } as never)).toThrow();
    });
  });

  describe('schema guard, when a repository is bypassed', () => {
    const tenantId = new Types.ObjectId(a.tenantId);

    describe.each([
      'Role',
      'Membership',
      'Invitation',
      'AuditLog',
      'Location',
      'Employee',
      'CompanySettings',
      'TaxClass',
      'DocumentSeries',
      'DocumentCounter',
      'CustomFieldDefinition',
      'CustomFieldCounter',
    ])('%s', (name) => {
      const m = () => db.connection.model<Record<string, unknown>>(name);
      const _id = new Types.ObjectId();

      it.each<[string, () => unknown]>([
        ['find', () => m().find({})],
        ['find by $ne', () => m().find({ tenantId: { $ne: null } })],
        ['find by $in', () => m().find({ tenantId: { $in: [tenantId] } })],
        ['find inside $or', () => m().find({ $or: [{ tenantId }, {}] })],
        ['findOne', () => m().findOne({ _id })],
        ['findById', () => m().findById(_id)],
        ['exists', () => m().exists({ _id })],
        ['countDocuments', () => m().countDocuments({})],
        ['estimatedDocumentCount', () => m().estimatedDocumentCount()],
        ['distinct', () => m().distinct('_id')],
        ['updateOne', () => m().updateOne({ _id }, { $set: {} })],
        ['updateMany', () => m().updateMany({}, { $set: {} })],
        ['replaceOne', () => m().replaceOne({ _id }, {})],
        ['findOneAndUpdate', () => m().findOneAndUpdate({ _id }, { $set: {} })],
        ['findByIdAndDelete', () => m().findByIdAndDelete(_id)],
        ['findOneAndReplace', () => m().findOneAndReplace({ _id }, {})],
        ['deleteOne', () => m().deleteOne({ _id })],
        ['deleteMany', () => m().deleteMany({})],
        ['aggregate', () => m().aggregate([{ $match: {} }])],
        [
          'aggregate with $lookup',
          () =>
            m().aggregate([
              { $match: { tenantId } },
              { $lookup: { from: 'roles', pipeline: [], as: 'r' } },
            ]),
        ],
        ['bulkWrite', () => m().bulkWrite([{ deleteMany: { filter: {} } }] as never)],
      ])('blocks unscoped %s', async (_op, run) => {
        await expect(async () => await run()).rejects.toThrow(/Tenant isolation|append-only/);
      });

      it('blocks moving a record to another tenant', async () => {
        const update = { $set: { tenantId: new Types.ObjectId(b.tenantId) } };
        await expect(async () => await m().updateOne({ tenantId, _id }, update)).rejects.toThrow(
          /tenantId cannot be changed|append-only/,
        );
      });
    });

    it.each([
      'Membership',
      'Invitation',
      'Location',
      'Employee',
      'CompanySettings',
      'TaxClass',
      'DocumentSeries',
      'DocumentCounter',
      'CustomFieldDefinition',
      'CustomFieldCounter',
    ])('%s rejects a null tenant', async (name) => {
      const query = async () => await db.connection.model(name).find({ tenantId: null });
      await expect(query).rejects.toThrow('Tenant isolation');
    });

    it('audit records cannot be changed or deleted even with a scope', async () => {
      const logs = db.connection.model<Record<string, unknown>>('AuditLog');
      await expect(async () => await logs.deleteMany({ tenantId })).rejects.toThrow('append-only');
      const update = async () => await logs.updateMany({ tenantId }, { $set: { action: 'x' } });
      await expect(update).rejects.toThrow('append-only');
    });

    it('blocks save() on a loaded document', async () => {
      const role = await newRole('loaded');
      const model = db.connection.model<Record<string, unknown>>('Role');
      const doc = await model.findOne({ _id: new Types.ObjectId(role.id), tenantId });
      doc!.set('name', 'changed');
      await expect(doc!.save()).rejects.toThrow('Tenant isolation');
    });
  });
});
