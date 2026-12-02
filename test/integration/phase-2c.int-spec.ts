import { Types } from 'mongoose';
import { TransactionRunner } from '../../src/core/contracts/transaction-runner';
import { issueTenantScope } from '../../src/core/tenancy/tenant-scope';
import { phase2c } from '../../src/infrastructure/database/migrations/0003-phase-2c';
import { DocumentNumberService } from '../../src/modules/settings/application/document-number.service';
import {
  CompanySettingsRepository,
  DEFAULT_COMPANY_SETTINGS,
} from '../../src/modules/settings/domain/company-settings';
import { DocumentSeriesRepository } from '../../src/modules/settings/domain/document-number';
import { TaxClassRepository } from '../../src/modules/settings/domain/tax';
import { createDatabaseContext, type DatabaseContext } from '../utils/database-context';

const id = () => new Types.ObjectId().toHexString();

describe('phase 2c persistence', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  describe('company settings', () => {
    it('starts with defaults and keeps one record per company', async () => {
      const scope = issueTenantScope(id());
      const repo = db.get(CompanySettingsRepository);
      expect(await repo.get(scope)).toEqual(DEFAULT_COMPANY_SETTINGS);
      const chosen = {
        currency: 'PKR',
        timeZone: 'Asia/Karachi',
        pricesIncludeTax: true,
        taxRounding: 'document' as const,
        expiryWindows: [120, 30],
      };
      await repo.save(scope, chosen);
      await repo.save(scope, { ...chosen, currency: 'USD' });
      expect(await repo.get(scope)).toEqual({ ...chosen, currency: 'USD', currencyLocked: false });
      const rows = db.connection.collection('company_settings');
      expect(await rows.countDocuments({ tenantId: new Types.ObjectId(scope.tenantId) })).toBe(1);
    });
  });

  describe('tax classes', () => {
    const scope = issueTenantScope(id());
    const repo = () => db.get(TaxClassRepository);
    const add = (code: string, rate = 1_700) => repo().create(scope, { code, name: code, rate });

    it('has one default at most, and only an active one', async () => {
      const [a, b] = [await add('STD'), await add('LOW', 500)];
      const run = <T>(work: () => Promise<T>) => db.get(TransactionRunner).run(work);
      await run(() => repo().makeDefault(scope, a.id));
      await run(() => repo().makeDefault(scope, b.id));
      const defaults = (await repo().list(scope)).filter(({ isDefault }) => isDefault);
      expect(defaults.map(({ code }) => code)).toEqual(['LOW']);
      expect((await repo().setStatus(scope, b.id, 'inactive'))?.isDefault).toBe(false);
      expect(await run(() => repo().makeDefault(scope, b.id))).toBeNull();
    });

    it('refuses a second default even when a service forgets to unmark', async () => {
      const model = db.connection.model('TaxClass');
      const tenantId = new Types.ObjectId(scope.tenantId);
      const base = { tenantId, name: 'x', rate: 0, isDefault: true };
      await model.create({ ...base, code: 'D1' });
      await expect(model.create({ ...base, code: 'D2' })).rejects.toThrow(/duplicate key/);
    });

    it('has codes unique per company', async () => {
      await add('ZERO', 0);
      await expect(add('ZERO')).rejects.toMatchObject({ code: 'TAX_CLASS_CODE_TAKEN' });
      const other = issueTenantScope(id());
      await expect(
        repo().create(other, { code: 'ZERO', name: 'x', rate: 0 }),
      ).resolves.toBeTruthy();
    });
  });

  describe('document numbers', () => {
    const numbers = () => db.get(DocumentNumberService);
    const run = <T>(work: () => Promise<T>) => db.get(TransactionRunner).run(work);
    const main = { id: id(), code: 'MAIN' };
    const north = { id: id(), code: 'NORTH' };

    it('counts per type and per location', async () => {
      const scope = issueTenantScope(id());
      const next = (type: 'sale' | 'goods-receipt', at = main) =>
        run(() => numbers().next(scope, type, at));
      expect(await next('sale')).toBe('SAL-MAIN-000001');
      expect(await next('sale')).toBe('SAL-MAIN-000002');
      expect(await next('sale', north)).toBe('SAL-NORTH-000001');
      expect(await next('goods-receipt')).toBe('GRN-MAIN-000001');
      expect(await run(() => numbers().next(scope, 'order', null))).toBe('ORD-000001');
    });

    it('uses the company format and continues the count after a change', async () => {
      const scope = issueTenantScope(id());
      expect(await run(() => numbers().next(scope, 'sale', main))).toBe('SAL-MAIN-000001');
      await db.get(DocumentSeriesRepository).save(scope, {
        type: 'sale',
        prefix: 'INV',
        padding: 3,
        perLocation: true,
      });
      expect(await run(() => numbers().next(scope, 'sale', main))).toBe('INV-MAIN-002');
    });

    it('needs a location when the type counts per location', async () => {
      const scope = issueTenantScope(id());
      await expect(run(() => numbers().next(scope, 'sale', null))).rejects.toThrow('location');
    });

    it('gives the number back when the document is not saved', async () => {
      const scope = issueTenantScope(id());
      const failing = run(async () => {
        await numbers().next(scope, 'sale', main);
        throw new Error('saving the sale failed');
      });
      await expect(failing).rejects.toThrow('failed');
      expect(await run(() => numbers().next(scope, 'sale', main))).toBe('SAL-MAIN-000001');
    });

    it('never gives the same number twice under parallel use, and leaves no gap', async () => {
      const scope = issueTenantScope(id());
      const issued = await Promise.all(
        Array.from({ length: 12 }, () => run(() => numbers().next(scope, 'sale', main))),
      );
      const expected = Array.from(
        { length: 12 },
        (_, i) => `SAL-MAIN-${String(i + 1).padStart(6, '0')}`,
      );
      expect([...issued].sort()).toEqual(expected);
    });

    it('keeps companies apart', async () => {
      const [a, b] = [issueTenantScope(id()), issueTenantScope(id())];
      await run(() => numbers().next(a, 'sale', main));
      await run(() => numbers().next(a, 'sale', main));
      expect(await run(() => numbers().next(b, 'sale', main))).toBe('SAL-MAIN-000001');
    });
  });

  describe('migration 0003', () => {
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
        role('cashier', ['tenant.read']),
        role('my-role', ['tenant.read']),
        { ...role('platform-super-admin', []), tenantId: null },
      ]);
      await phase2c.up(db.connection);
      await phase2c.up(db.connection);
      const byKey = async (key: string) =>
        (await roles.findOne({ key, tenantId: key.startsWith('platform') ? null : tenantId }))!
          .permissions as string[];
      expect(await byKey('company-admin')).toEqual([
        'tenant.read',
        'settings.read',
        'settings.manage',
      ]);
      expect(await byKey('cashier')).toEqual(['tenant.read', 'settings.read']);
      expect(await byKey('my-role')).toEqual(['tenant.read']);
      expect(await byKey('platform-super-admin')).toEqual([]);
    });
  });
});
