import { Types } from 'mongoose';
import { TenantStarterData } from '../../src/core/contracts/tenant-starter-data';
import { DomainError } from '../../src/core/contracts/domain-error';
import type { TenantActor } from '../../src/core/tenancy/actor';
import { issueTenantScope, type TenantScope } from '../../src/core/tenancy/tenant-scope';
import { phase3a } from '../../src/infrastructure/database/migrations/0005-phase-3a';
import { phase3b } from '../../src/infrastructure/database/migrations/0006-phase-3b';
import { migrations } from '../../src/infrastructure/database/migrations/migrations';
import {
  TENANT_PERMISSIONS,
  TENANT_ROLE_TEMPLATES,
} from '../../src/modules/access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../src/modules/audit/domain/audit-log';
import { BrandService } from '../../src/modules/catalog/application/brand.service';
import { CategoryService } from '../../src/modules/catalog/application/category.service';
import {
  ProductService,
  type ProductInput,
} from '../../src/modules/catalog/application/product.service';
import { UnitService } from '../../src/modules/catalog/application/unit.service';
import { BrandRepository } from '../../src/modules/catalog/domain/brand';
import { CategoryRepository } from '../../src/modules/catalog/domain/category';
import { ProductCodeRepository, ProductRepository } from '../../src/modules/catalog/domain/product';
import { STARTER_UNITS, UnitRepository } from '../../src/modules/catalog/domain/unit';
import { CustomFieldService } from '../../src/modules/custom-fields/application/custom-field.service';
import { SettingsService } from '../../src/modules/settings/application/settings.service';
import {
  CompanySettingsRepository,
  DEFAULT_EXPIRY_WINDOWS,
} from '../../src/modules/settings/domain/company-settings';
import { createDatabaseContext, type DatabaseContext } from '../utils/database-context';

const id = () => new Types.ObjectId().toHexString();

const actorOf = (scope: TenantScope, permissions: readonly string[] = TENANT_PERMISSIONS) =>
  ({
    userId: id(),
    email: 'owner@example.test',
    emailVerified: true,
    isPlatformUser: false,
    requestId: 'test',
    ip: '127.0.0.1',
    tenant: {
      scope,
      membershipId: id(),
      isOwner: permissions === TENANT_PERMISSIONS,
      permissions: new Set(permissions),
      locations: new Map(),
    },
  }) as TenantActor;

/** A copy without some keys, as a client that never knew them would send it. */
function omit<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

const failureOf = async (work: Promise<unknown>) => {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof DomainError ? error.code : String(error);
  }
};

const SETTINGS = { timeZone: 'UTC', pricesIncludeTax: false, taxRounding: 'line' as const };

describe('catalog persistence', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  const units = () => db.get(UnitService);
  const categories = () => db.get(CategoryService);
  const brands = () => db.get(BrandService);
  const products = () => db.get(ProductService);
  let n = 0;

  /** A company with starter units, a category, a brand and a currency. */
  async function company(currency: string | null = 'PKR') {
    const scope = issueTenantScope(id());
    const actor = actorOf(scope);
    await db.get(TenantStarterData).create(scope);
    const all = await units().list(scope);
    const unit = (code: string) => all.find((u) => u.code === code)!;
    const category = await categories().create(actor, {
      name: `Cat ${++n}`,
      description: '',
      parentId: null,
    });
    const brand = await brands().create(actor, `Brand ${++n}`);
    if (currency) await db.get(SettingsService).update(actor, { ...SETTINGS, currency });
    return { scope, actor, unit, category, brand };
  }

  type Company = Awaited<ReturnType<typeof company>>;

  const input = (c: Company, extra: Partial<ProductInput> = {}): ProductInput => ({
    name: `Paracetamol ${++n}`,
    sku: `SKU-${++n}`,
    genericName: 'Paracetamol',
    brandId: c.brand.id,
    categoryId: c.category.id,
    manufacturer: '',
    dosageForm: 'tablet',
    strength: '500 mg',
    description: '',
    baseUnitId: c.unit('TAB').id,
    taxClassId: null,
    packaging: [
      {
        unitId: c.unit('TAB').id,
        factor: 1,
        sellable: true,
        purchasable: false,
        price: 500,
        barcode: null,
        status: 'active',
      },
      {
        unitId: c.unit('BOX').id,
        factor: 100,
        sellable: true,
        purchasable: true,
        price: 45_000,
        cost: 30_000,
        barcode: null,
        status: 'active',
      },
    ],
    currency: 'PKR',
    ...extra,
  });

  describe('migrations 0005 and 0006', () => {
    it('follow 0004, in order', () => {
      const ids = migrations.map((m) => m.id);
      const at = ids.indexOf('0004-phase-2d');
      expect(ids.slice(at + 1, at + 3)).toEqual(['0005-phase-3a', '0006-phase-3b']);
    });

    it('grant catalog permissions to starting roles only, add starter units and can run again', async () => {
      const roles = db.connection.collection('roles');
      const tenantId = new Types.ObjectId();
      const other = new Types.ObjectId();
      await db.connection.collection('tenants').insertMany([
        { _id: tenantId, name: 'Old A', slug: `old-a-${++n}`, status: 'active' },
        { _id: other, name: 'Old B', slug: `old-b-${++n}`, status: 'suspended' },
      ]);
      const role = (key: string, permissions: string[]) => ({
        _id: new Types.ObjectId(),
        tenantId,
        key,
        name: key,
        permissions,
      });
      await roles.insertMany([
        role('company-admin', ['tenant.read']),
        role('pharmacist', ['tenant.read']),
        role('cashier', ['tenant.read']),
        role('accountant', ['tenant.read']),
        role('my-role', ['tenant.read']),
        { ...role('platform-super-admin', []), tenantId: null },
      ]);
      // A company that renamed a starter unit keeps its name.
      await db.connection.collection('units').insertOne({
        tenantId,
        code: 'TAB',
        name: 'Tabs',
        status: 'inactive',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const location = {
        _id: new Types.ObjectId(),
        tenantId,
        type: 'branch',
        code: 'KEEP',
        name: 'Keep',
        status: 'active',
      };
      await db.connection.collection('locations').insertOne(location);
      const settings = {
        _id: new Types.ObjectId(),
        tenantId,
        currency: 'PKR',
        timeZone: 'UTC',
        pricesIncludeTax: false,
        taxRounding: 'line',
      };
      await db.connection.collection('company_settings').insertOne(settings);

      await phase3a.up(db.connection);
      await phase3a.up(db.connection);
      await phase3b.up(db.connection);
      await phase3b.up(db.connection);

      const permissionsOf = async (key: string) =>
        (await roles.findOne({ key, tenantId: key.startsWith('platform') ? null : tenantId }))!
          .permissions as string[];
      expect(await permissionsOf('company-admin')).toEqual([
        'tenant.read',
        'catalog.read',
        'catalog.manage',
        'catalog.costs.read',
      ]);
      expect(await permissionsOf('pharmacist')).toEqual([
        'tenant.read',
        'catalog.read',
        'catalog.manage',
      ]);
      expect(await permissionsOf('cashier')).toEqual(['tenant.read', 'catalog.read']);
      expect(await permissionsOf('accountant')).toEqual([
        'tenant.read',
        'catalog.read',
        'catalog.costs.read',
      ]);
      expect(await permissionsOf('my-role')).toEqual(['tenant.read']);
      expect(await permissionsOf('platform-super-admin')).toEqual([]);

      const unitsOf = (t: Types.ObjectId) =>
        db.connection.collection('units').find({ tenantId: t }).toArray();
      for (const t of [tenantId, other]) {
        expect((await unitsOf(t)).map((u) => u.code).sort()).toEqual(
          STARTER_UNITS.map((u) => u.code).sort(),
        );
      }
      const tab = (await unitsOf(tenantId)).find((u) => u.code === 'TAB')!;
      expect([tab.name, tab.status]).toEqual(['Tabs', 'inactive']);

      expect(await db.connection.collection('locations').findOne({ _id: location._id })).toEqual(
        location,
      );
      expect(
        await db.connection.collection('company_settings').findOne({ _id: settings._id }),
      ).toEqual(settings);
      // Missing settings read as the defaults, without rewriting the record.
      const stored = await db
        .get(CompanySettingsRepository)
        .get(issueTenantScope(tenantId.toHexString()));
      expect(stored.expiryWindows).toEqual(DEFAULT_EXPIRY_WINDOWS);
      expect(stored.currencyLocked).toBe(false);
    });

    it('agree with the templates of new companies', async () => {
      const c = db.connection.collection('roles');
      for (const { key, permissions } of TENANT_ROLE_TEMPLATES.filter(
        (t) => t.key !== 'company-owner',
      )) {
        const rows = await c.find({ key, tenantId: { $ne: null } }).toArray();
        for (const row of rows.filter((r) => (r.permissions as string[]).includes('tenant.read'))) {
          const granted = (row.permissions as string[]).filter((p) => p.startsWith('catalog.'));
          const expected = permissions.filter((p) => p.startsWith('catalog.'));
          expect(granted.sort()).toEqual([...expected].sort());
        }
      }
    });

    it('create the unique indexes, all starting with the company', async () => {
      const indexes = async (name: string) => db.connection.collection(name).indexes();
      expect(await indexes('products')).toContainEqual(
        expect.objectContaining({ key: { tenantId: 1, skuKey: 1 }, unique: true }),
      );
      expect(await indexes('product_codes')).toContainEqual(
        expect.objectContaining({ key: { tenantId: 1, code: 1 }, unique: true }),
      );
      for (const name of ['units', 'brands', 'categories', 'products', 'product_codes']) {
        for (const index of await indexes(name)) {
          if (index.unique) expect(Object.keys(index.key)[0]).toBe('tenantId');
        }
      }
    });
  });

  describe('isolation', () => {
    it('never reads or writes another company’s records', async () => {
      const a = await company();
      const b = await company();
      const product = await products().create(
        a.actor,
        input(a, { packaging: [], baseUnitId: null }),
        'draft',
      );
      expect(await db.get(ProductRepository).findById(b.scope, product.id)).toBeNull();
      expect(await db.get(UnitRepository).findById(b.scope, a.unit('TAB').id)).toBeNull();
      expect(await db.get(BrandRepository).findById(b.scope, a.brand.id)).toBeNull();
      expect(await db.get(CategoryRepository).findById(b.scope, a.category.id)).toBeNull();
      expect(await failureOf(units().rename(b.actor, a.unit('TAB').id, 'x'))).toBe('NOT_FOUND');
      expect(await failureOf(brands().setStatus(b.actor, a.brand.id, 'inactive'))).toBe(
        'NOT_FOUND',
      );
      expect(await failureOf(products().update(b.actor, product.id, 1, input(b)))).toBe(
        'NOT_FOUND',
      );
      // B cannot put A's references into its own product.
      const crossed = input(b, { categoryId: a.category.id });
      expect(await failureOf(products().create(b.actor, crossed, 'draft'))).toBe(
        'PRODUCT_REFERENCE_INACTIVE',
      );
      const page = await products().page(
        b.scope,
        { page: 1, limit: 100, sortBy: 'name', sortOrder: 'asc' },
        {},
      );
      expect(page.items.map((p) => p.id)).not.toContain(product.id);
    });

    it('same SKU and barcode in two companies are fine', async () => {
      const a = await company();
      const b = await company();
      const withCode = (c: Company) => {
        const base = input(c, { sku: 'SHARED-1' });
        return {
          ...base,
          packaging: [{ ...base.packaging[0]!, barcode: '8964000000017' }, base.packaging[1]!],
        };
      };
      await products().create(a.actor, withCode(a), 'active');
      await products().create(b.actor, withCode(b), 'active');
      const found = await products().lookup(b.scope, '8964000000017');
      expect(found.product.sku).toBe('SHARED-1');
    });

    it.each(['Unit', 'Brand', 'Category', 'Product', 'ProductCode'])(
      'the schema guard refuses unscoped queries on %s',
      async (model) => {
        await expect(db.connection.model(model).find({}).exec()).rejects.toThrow(
          'Tenant isolation',
        );
        await expect(db.connection.model(model).updateMany({}, {}).exec()).rejects.toThrow(
          'Tenant isolation',
        );
      },
    );
  });

  describe('units, brands and categories', () => {
    it('keeps unit codes unique and refuses deactivating a unit of an active product', async () => {
      const c = await company();
      expect(await failureOf(units().create(c.actor, { code: 'TAB', name: 'Again' }))).toBe(
        'UNIT_CODE_TAKEN',
      );
      await products().create(c.actor, input(c), 'active');
      expect(await failureOf(units().setStatus(c.actor, c.unit('BOX').id, 'inactive'))).toBe(
        'UNIT_IN_USE',
      );
      const strip = await units().setStatus(c.actor, c.unit('STRIP').id, 'inactive');
      expect(strip.status).toBe('inactive');
    });

    it('keeps brand names unique ignoring case and refuses deactivating a used brand', async () => {
      const c = await company();
      await brands().create(c.actor, 'Getz Pharma');
      expect(await failureOf(brands().create(c.actor, '  getz   PHARMA '))).toBe(
        'BRAND_NAME_TAKEN',
      );
      await products().create(c.actor, input(c), 'active');
      expect(await failureOf(brands().setStatus(c.actor, c.brand.id, 'inactive'))).toBe(
        'BRAND_IN_USE',
      );
    });

    it('builds a tree of three levels and moves subtrees', async () => {
      const c = await company();
      const make = (name: string, parentId: string | null) =>
        categories().create(c.actor, { name, description: '', parentId });
      const a = await make('Medicines', null);
      const b = await make('Pain', a.id);
      const leaf = await make('Tablets', b.id);
      expect([a.depth, b.depth, leaf.depth]).toEqual([1, 2, 3]);
      expect(await failureOf(make('Too deep', leaf.id))).toBe('CATEGORY_DEPTH');
      expect(await failureOf(make('pain', a.id))).toBe('CATEGORY_NAME_TAKEN');
      const move = (target: typeof a, parentId: string | null) =>
        categories().update(c.actor, target.id, { ...target, parentId });
      expect(await failureOf(move(a, leaf.id))).toBe('CATEGORY_CYCLE');
      const other = await make('Other', null);
      const otherChild = await make('Other child', other.id);
      expect(await failureOf(move(b, otherChild.id))).toBe('CATEGORY_DEPTH');
      await move(b, other.id);
      const moved = await categories().get(c.scope, leaf.id);
      expect(moved.ancestorIds).toEqual([other.id, b.id]);
      await move(b, null);
      expect((await categories().get(c.scope, leaf.id)).depth).toBe(2);
    });

    it('protects active subcategories and products when deactivating', async () => {
      const c = await company();
      const child = await categories().create(c.actor, {
        name: 'Child',
        description: '',
        parentId: c.category.id,
      });
      expect(await failureOf(categories().setStatus(c.actor, c.category.id, 'inactive'))).toBe(
        'CATEGORY_HAS_CHILDREN',
      );
      await categories().setStatus(c.actor, child.id, 'inactive');
      await products().create(c.actor, input(c), 'active');
      expect(await failureOf(categories().setStatus(c.actor, c.category.id, 'inactive'))).toBe(
        'CATEGORY_IN_USE',
      );
    });

    it('stores category custom fields through the shared service', async () => {
      const c = await company();
      await db.get(CustomFieldService).create(c.actor, {
        entity: 'category',
        key: 'shelf',
        type: 'text',
        label: 'Shelf',
        required: true,
      } as never);
      const make = (customFields?: unknown) =>
        categories().create(c.actor, {
          name: `S${++n}`,
          description: '',
          parentId: null,
          customFields,
        });
      expect(await failureOf(make())).toBe('CUSTOM_FIELD_VALUES_INVALID');
      expect((await make({ shelf: 'B4' })).customFields).toEqual({ shelf: 'B4' });
    });
  });

  describe('products', () => {
    it('saves a complete product and its barcodes, and finds it by barcode or SKU', async () => {
      const c = await company();
      const base = input(c, { sku: 'pan-500' });
      const product = await products().create(
        c.actor,
        { ...base, packaging: [base.packaging[0]!, { ...base.packaging[1]!, barcode: ' box-1 ' }] },
        'active',
      );
      expect(product).toMatchObject({ status: 'active', version: 1, currency: 'PKR' });
      expect(product.packaging[1]).toMatchObject({ factor: 100, barcode: 'BOX-1', cost: 30_000 });
      expect(await products().lookup(c.scope, 'box-1')).toMatchObject({
        matchedBy: 'barcode',
        packagingId: product.packaging[1]!.id,
      });
      expect((await products().lookup(c.scope, 'PAN-500')).matchedBy).toBe('sku');
      expect(await failureOf(products().lookup(c.scope, 'nothing'))).toBe('NOT_FOUND');
    });

    it('allows exactly one of many parallel creations with the same SKU', async () => {
      const c = await company();
      const results = await Promise.allSettled(
        ['dup-1', 'DUP-1', 'Dup-1', 'dUp-1', 'DUP-1', 'dup-1'].map((sku) =>
          products().create(c.actor, input(c, { sku }), 'draft'),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of results.filter((r) => r.status === 'rejected')) {
        expect((r.reason as DomainError).code).toBe('SKU_TAKEN');
      }
    });

    it('allows exactly one of many parallel creations with the same barcode', async () => {
      const c = await company();
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () => {
          // Without amounts, so nothing else (such as the currency lock) puts them in a row:
          // only the unique index of the registry can stop the second one.
          const base = input(c, { currency: null });
          const level = { ...base.packaging[0]!, barcode: '5012345678900', price: null };
          return products().create(c.actor, { ...base, packaging: [level] }, 'draft');
        }),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of results.filter((r) => r.status === 'rejected')) {
        expect((r.reason as DomainError).code).toBe('BARCODE_TAKEN');
      }
      const codes = db.connection.collection('product_codes');
      expect(await codes.countDocuments({ code: '5012345678900' })).toBe(1);
    });

    it('never gives a barcode to another product, even after removal or deactivation', async () => {
      const c = await company();
      const base = input(c);
      const withCode = { ...base, packaging: [{ ...base.packaging[0]!, barcode: 'KEEP-1' }] };
      const first = await products().create(c.actor, withCode, 'active');
      await products().update(c.actor, first.id, 1, base);
      await products().setStatus(c.actor, first.id, 'inactive');
      const second = { ...input(c), packaging: [{ ...base.packaging[0]!, barcode: 'keep-1' }] };
      expect(await failureOf(products().create(c.actor, second, 'draft'))).toBe('BARCODE_TAKEN');
      // The product that owns it may use it again.
      const again = await products().update(c.actor, first.id, 3, withCode);
      expect(again.packaging[0]!.barcode).toBe('KEEP-1');
      expect(await failureOf(products().lookup(c.scope, 'KEEP-1'))).toBeNull();
    });

    it('the repository itself refuses a stale version, also outside a transaction', async () => {
      const c = await company();
      const product = await products().create(c.actor, input(c), 'draft');
      const repo = db.get(ProductRepository);
      const write = { ...product, name: 'Changed' };
      expect(await repo.update(c.scope, product.id, 1, write)).not.toBeNull();
      expect(await repo.update(c.scope, product.id, 1, { ...write, name: 'Stale' })).toBeNull();
      expect(await repo.setStatus(c.scope, product.id, 1, 'inactive')).toBeNull();
      expect((await products().get(c.scope, product.id)).name).toBe('Changed');
    });

    it('refuses a stale version and lets only one of two parallel edits win', async () => {
      const c = await company();
      const product = await products().create(c.actor, input(c), 'draft');
      const edit = (name: string) =>
        products().update(c.actor, product.id, 1, { ...input(c, { sku: product.sku }), name });
      const results = await Promise.allSettled([edit('One'), edit('Two'), edit('Three')]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await failureOf(edit('Late'))).toBe('VERSION_CONFLICT');
      expect((await products().get(c.scope, product.id)).version).toBe(2);
      expect(await failureOf(products().setStatus(c.actor, product.id, 'active', 1))).toBe(
        'VERSION_CONFLICT',
      );
    });

    it('activates only complete products with active references', async () => {
      const c = await company();
      const draft = await products().create(
        c.actor,
        input(c, { categoryId: null, packaging: [], baseUnitId: null }),
        'draft',
      );
      expect(await failureOf(products().setStatus(c.actor, draft.id, 'active'))).toBe(
        'PRODUCT_INCOMPLETE',
      );
      const complete = await products().create(c.actor, input(c), 'draft');
      await brands().setStatus(c.actor, c.brand.id, 'inactive');
      expect(await failureOf(products().setStatus(c.actor, complete.id, 'active'))).toBe(
        'PRODUCT_REFERENCE_INACTIVE',
      );
      await brands().setStatus(c.actor, c.brand.id, 'active');
      expect((await products().setStatus(c.actor, complete.id, 'active')).status).toBe('active');
      expect(await failureOf(products().setStatus(c.actor, complete.id, 'draft'))).toBe(
        'INVALID_STATUS_TRANSITION',
      );
    });

    it('changes many statuses all or nothing', async () => {
      const c = await company();
      const good = await products().create(c.actor, input(c), 'draft');
      const bad = await products().create(c.actor, input(c, { categoryId: null }), 'draft');
      expect(await failureOf(products().setStatusMany(c.actor, [good.id, bad.id], 'active'))).toBe(
        'BULK_STATUS_REFUSED',
      );
      expect((await products().get(c.scope, good.id)).status).toBe('draft');
      const done = await products().setStatusMany(c.actor, [good.id, bad.id], 'inactive');
      expect(done.map((p) => p.status)).toEqual(['inactive', 'inactive']);
    });

    it('keeps unit and factor of levels used by documents', async () => {
      const c = await company();
      const product = await products().create(c.actor, input(c), 'active');
      const [base, box] = product.packaging;
      await db.get(ProductService).recordStockUse(c.actor, product.id, [box!.id]);
      const resend = (change: Record<string, unknown>) =>
        products().update(c.actor, product.id, product.version, {
          ...input(c, { sku: product.sku }),
          packaging: [
            { ...base!, id: base!.id },
            { ...box!, id: box!.id, ...change },
          ],
        });
      expect(await failureOf(resend({ factor: 50 }))).toBe('PACKAGING_LOCKED');
      expect(await failureOf(resend({ unitId: c.unit('PACK').id }))).toBe('PACKAGING_LOCKED');
      const kept = await resend({ price: 46_000 });
      expect(kept.packaging[1]).toMatchObject({ factor: 100, locked: true, price: 46_000 });
    });

    it('stores product custom fields through the shared service', async () => {
      const c = await company();
      await db.get(CustomFieldService).create(c.actor, {
        entity: 'product',
        key: 'schedule',
        type: 'text',
        label: 'Schedule',
      } as never);
      const product = await products().create(
        c.actor,
        input(c, { customFields: { schedule: 'G' } }),
        'draft',
      );
      expect(product.customFields).toEqual({ schedule: 'G' });
      expect(
        await failureOf(
          products().create(c.actor, input(c, { customFields: { nope: 1 } }), 'draft'),
        ),
      ).toBe('CUSTOM_FIELD_VALUES_INVALID');
    });

    it('writes the audit log with changed field names, never values', async () => {
      const c = await company();
      const product = await products().create(c.actor, input(c), 'draft');
      // Levels are sent back with their ids, as the form does; without ids they would be new.
      const packaging = input(c).packaging.map((level, i) => ({
        ...level,
        id: product.packaging[i]!.id,
      }));
      await products().update(c.actor, product.id, 1, {
        ...input(c, { sku: product.sku }),
        name: 'Renamed',
        packaging,
      });
      const log = await db
        .get(AuditLog)
        .pageTenant(c.scope, { page: 1, limit: 50, sortBy: 'createdAt', sortOrder: 'desc' });
      const updated = log.items.find((e) => e.action === 'product.updated')!;
      expect(updated.metadata).toMatchObject({ changed: ['name'] });
      expect(JSON.stringify(log.items)).not.toContain('Renamed');
      expect(JSON.stringify(log.items)).not.toContain('30000');
      expect(log.items.filter((e) => e.action === 'settings.currency-locked')).toHaveLength(1);
    });
  });

  describe('costs', () => {
    const editor = (scope: TenantScope) => actorOf(scope, ['catalog.read', 'catalog.manage']);

    it('cannot be sent without the cost permission, and stored costs survive such edits', async () => {
      const c = await company();
      const product = await products().create(c.actor, input(c), 'draft');
      const without = editor(c.scope);
      expect(await failureOf(products().create(without, input(c), 'draft'))).toBe(
        'COSTS_FORBIDDEN',
      );
      const resend = input(c, { sku: product.sku, name: 'Changed' });
      const packaging = product.packaging.map((level) => omit(level, 'cost', 'locked'));
      const saved = await products().update(without, product.id, 1, { ...resend, packaging });
      expect(saved.packaging[1]!.cost).toBe(30_000);
    });
  });

  describe('currency', () => {
    it('is needed before the first price, and then locked', async () => {
      const c = await company(null);
      expect(await failureOf(products().create(c.actor, input(c), 'draft'))).toBe(
        'CURRENCY_REQUIRED',
      );
      // A product without amounts needs no currency.
      const priceless = input(c, {
        currency: null,
        packaging: input(c).packaging.map((l) => ({ ...l, price: null, cost: null })),
      });
      await products().create(c.actor, priceless, 'draft');
      const settings = db.get(SettingsService);
      await settings.update(c.actor, { ...SETTINGS, currency: 'PKR' });
      expect((await settings.get(c.scope)).currencyLocked).toBe(false);
      await settings.update(c.actor, { ...SETTINGS, currency: 'USD' });
      expect(await failureOf(products().create(c.actor, input(c), 'draft'))).toBe(
        'CURRENCY_MISMATCH',
      );
      await products().create(c.actor, input(c, { currency: 'USD' }), 'draft');
      expect((await settings.get(c.scope)).currencyLocked).toBe(true);
      expect(await failureOf(settings.update(c.actor, { ...SETTINGS, currency: 'PKR' }))).toBe(
        'CURRENCY_LOCKED',
      );
      // Other settings can still change.
      const saved = await settings.update(c.actor, {
        ...SETTINGS,
        currency: 'USD',
        timeZone: 'Asia/Karachi',
        expiryWindows: [30, 120],
      });
      expect([saved.timeZone, saved.expiryWindows]).toEqual(['Asia/Karachi', [120, 30]]);
    });

    it('a first price and a currency change in parallel never both succeed', async () => {
      for (let round = 0; round < 6; round++) {
        const c = await company('PKR');
        const [price, change] = await Promise.allSettled([
          products().create(c.actor, input(c), 'draft'),
          db.get(SettingsService).update(c.actor, { ...SETTINGS, currency: 'EUR' }),
        ]);
        expect([price.status, change.status]).not.toEqual(['fulfilled', 'fulfilled']);
        const settings = await db.get(SettingsService).get(c.scope);
        if (price.status === 'fulfilled') {
          expect(settings).toMatchObject({ currency: 'PKR', currencyLocked: true });
          expect(price.value.currency).toBe('PKR');
        } else {
          expect(settings).toMatchObject({ currency: 'EUR', currencyLocked: false });
        }
      }
    });
  });

  describe('races with deactivation', () => {
    it('a unit is never inactive while an active product uses it', async () => {
      for (let round = 0; round < 6; round++) {
        const c = await company();
        const product = await products().create(c.actor, input(c), 'draft');
        await Promise.allSettled([
          products().setStatus(c.actor, product.id, 'active'),
          units().setStatus(c.actor, c.unit('BOX').id, 'inactive'),
        ]);
        const box = await units().get(c.scope, c.unit('BOX').id);
        const current = await products().get(c.scope, product.id);
        expect([current.status, box.status]).not.toEqual(['active', 'inactive']);
      }
    });

    it('a category never ends up inactive with an active child or product', async () => {
      for (let round = 0; round < 6; round++) {
        const c = await company();
        const product = await products().create(c.actor, input(c), 'draft');
        await Promise.allSettled([
          categories().create(c.actor, { name: 'Kid', description: '', parentId: c.category.id }),
          products().setStatus(c.actor, product.id, 'active'),
          categories().setStatus(c.actor, c.category.id, 'inactive'),
        ]);
        const parent = await categories().get(c.scope, c.category.id);
        if (parent.status === 'inactive') {
          const kids = (await categories().list(c.scope, 'active')).filter(
            (k) => k.parentId === parent.id,
          );
          expect(kids).toHaveLength(0);
          expect((await products().get(c.scope, product.id)).status).not.toBe('active');
        }
      }
    });

    it('two moves in parallel never make a cycle', async () => {
      for (let round = 0; round < 6; round++) {
        const c = await company();
        const a = await categories().create(c.actor, {
          name: 'A',
          description: '',
          parentId: null,
        });
        const b = await categories().create(c.actor, {
          name: 'B',
          description: '',
          parentId: null,
        });
        await Promise.allSettled([
          categories().update(c.actor, a.id, { ...a, parentId: b.id }),
          categories().update(c.actor, b.id, { ...b, parentId: a.id }),
        ]);
        const [x, y] = [
          await categories().get(c.scope, a.id),
          await categories().get(c.scope, b.id),
        ];
        expect(x.parentId === y.id && y.parentId === x.id).toBe(false);
      }
    });
  });

  it('gives new companies the starter units once', async () => {
    const scope = issueTenantScope(id());
    await db.get(TenantStarterData).create(scope);
    await db.get(TenantStarterData).create(scope);
    expect((await units().list(scope)).map((u) => u.code).sort()).toEqual(
      STARTER_UNITS.map((u) => u.code).sort(),
    );
    expect(db.get(ProductCodeRepository)).toBeDefined();
  });
});
