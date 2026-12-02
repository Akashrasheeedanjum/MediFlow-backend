import { Types } from 'mongoose';
import { BOM, csvRow } from '../../src/common/spreadsheet/csv';
import { numberText, readXlsx, writeXlsx } from '../../src/common/spreadsheet/xlsx';
import { writeZip } from '../../src/common/spreadsheet/zip';
import { DomainError } from '../../src/core/contracts/domain-error';
import { TenantStarterData } from '../../src/core/contracts/tenant-starter-data';
import type { TenantActor } from '../../src/core/tenancy/actor';
import { issueTenantScope, type TenantScope } from '../../src/core/tenancy/tenant-scope';
import {
  PERMISSION,
  TENANT_PERMISSIONS,
} from '../../src/modules/access-control/domain/constants/permission-catalog';
import { BrandService } from '../../src/modules/catalog/application/brand.service';
import { CategoryService } from '../../src/modules/catalog/application/category.service';
import { ProductImportService } from '../../src/modules/catalog/application/product-import.service';
import { ProductService } from '../../src/modules/catalog/application/product.service';
import { UnitService } from '../../src/modules/catalog/application/unit.service';
import { parseMoney } from '../../src/modules/catalog/domain/product-import';
import { ProductRepository } from '../../src/modules/catalog/domain/product';
import { SettingsService } from '../../src/modules/settings/application/settings.service';
import { createDatabaseContext, type DatabaseContext } from '../utils/database-context';

const id = () => new Types.ObjectId().toHexString();

function actorOf(
  scope: TenantScope,
  permissions: readonly string[] = TENANT_PERMISSIONS,
): TenantActor {
  return {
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
  };
}

const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof DomainError ? error.code : String(error);
  }
};

const HEADER = [
  'SKU',
  'Product Name',
  'Brand',
  'Category',
  'Base Unit',
  'Barcode',
  'Selling Price',
  'Purchase Price',
  'Pack Unit',
  'Units per Pack',
  'Pack Selling Price',
  'Status',
];
type Row = Partial<Record<(typeof HEADER)[number], string>>;
const line = (row: Row) => HEADER.map((h) => row[h] ?? '');
const good = (n: number, extra: Row = {}): Row => ({
  SKU: `IMP-${n}`,
  'Product Name': `Imported ${n}`,
  Brand: 'Acme',
  Category: 'Pain',
  'Base Unit': 'TAB',
  'Selling Price': '5.50',
  ...extra,
});
const xlsx = (rows: Row[]) =>
  writeXlsx([{ name: 'Products', header: true, rows: [HEADER, ...rows.map(line)] }]);
const csv = (rows: Row[]) =>
  Buffer.from([HEADER, ...rows.map(line)].map((r) => csvRow(r)).join(''), 'utf8');

describe('product import', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  const imports = () => db.get(ProductImportService);
  let n = 0;

  async function company() {
    const scope = issueTenantScope(id());
    const actor = actorOf(scope);
    await db.get(TenantStarterData).create(scope);
    await db.get(SettingsService).update(actor, {
      currency: 'PKR',
      timeZone: 'UTC',
      pricesIncludeTax: false,
      taxRounding: 'line',
    });
    await db.get(BrandService).create(actor, 'Acme');
    await db.get(CategoryService).create(actor, { name: 'Pain', description: '', parentId: null });
    return { scope, actor };
  }
  type Company = Awaited<ReturnType<typeof company>>;

  const upload = (c: Company, file: Buffer, name = 'products.xlsx', actor = c.actor) =>
    imports().upload(actor, { originalName: name, buffer: file });
  const rowsOf = async (c: Company, importId: string) =>
    (
      await imports().rowPage(c.actor.tenant, importId, {
        page: 1,
        limit: 100,
        sortBy: 'rowNumber',
        sortOrder: 'asc',
      })
    ).items;
  const codesOf = async (c: Company, importId: string, rowNumber: number) =>
    (await rowsOf(c, importId)).find((r) => r.rowNumber === rowNumber)!.errors.map((e) => e.code);
  const run = async (c: Company, importId: string) => {
    await imports().confirm(c.actor, importId);
    await imports().settled(importId);
    return imports().get(c.actor.tenant, importId);
  };

  it('imports a valid Excel file only after confirmation, through the catalog rules', async () => {
    const c = await company();
    const preview = await upload(
      c,
      xlsx([
        good(++n, { Barcode: '8961234500011', 'Purchase Price': '3.20' }),
        good(++n, { 'Pack Unit': 'BOX', 'Units per Pack': '100', 'Pack Selling Price': '500' }),
      ]),
    );
    expect(preview).toMatchObject({ status: 'validated', fileType: 'xlsx' });
    expect(preview.totals).toMatchObject({ rows: 2, valid: 2, invalid: 0 });
    // Nothing exists before the confirmation.
    expect(await db.get(ProductRepository).existingSkuKeys(c.scope, [`IMP-${n - 1}`])).toEqual([]);

    const done = await run(c, preview.id);
    expect(done).toMatchObject({ status: 'completed' });
    expect(done.totals).toMatchObject({ imported: 2, failed: 0 });
    const lookup = await db.get(ProductService).lookup(c.scope, '8961234500011');
    expect(lookup.product).toMatchObject({ status: 'active', currency: 'PKR' });
    expect(lookup.product.packaging[0]).toMatchObject({ price: 550, cost: 320, factor: 1 });
    const boxed = await db.get(ProductService).lookup(c.scope, `IMP-${n}`);
    expect(boxed.product.packaging.map((l) => [l.factor, l.price])).toEqual([
      [1, 550],
      [100, 50000],
    ]);
    const rows = await rowsOf(c, preview.id);
    expect(rows.every((r) => r.status === 'imported' && r.productId)).toBe(true);
  });

  it('imports a CSV file with semicolons and a byte order mark', async () => {
    const c = await company();
    const text = [HEADER, line(good(++n))].map((r) => r.join(';')).join('\r\n');
    const preview = await upload(c, Buffer.from(`${BOM}${text}`, 'utf8'), 'p.csv');
    expect(preview).toMatchObject({ fileType: 'csv', totals: { valid: 1 } });
    expect((await run(c, preview.id)).totals.imported).toBe(1);
  });

  it('reports missing required fields per row, and refuses a file without required columns', async () => {
    const c = await company();
    const preview = await upload(
      c,
      xlsx([
        good(++n, { SKU: '' }),
        good(++n, { 'Product Name': '' }),
        good(++n, { 'Base Unit': '' }),
      ]),
    );
    expect(preview.totals).toMatchObject({ valid: 0, invalid: 3 });
    expect(preview.issues.missingRequired).toBe(3);
    expect(await codesOf(c, preview.id, 2)).toContain('REQUIRED');
    const noSku = writeXlsx([
      {
        name: 'P',
        rows: [
          ['Product Name', 'Base Unit'],
          ['A', 'TAB'],
        ],
      },
    ]);
    expect(await codeOf(upload(c, noSku))).toBe('IMPORT_COLUMNS_MISSING');
    expect(await codeOf(imports().confirm(c.actor, preview.id))).toBe('IMPORT_NOTHING_TO_IMPORT');
  });

  it('rejects duplicate SKUs in the file and SKUs that exist, and never changes products', async () => {
    const c = await company();
    const first = await upload(c, xlsx([good(++n)]));
    await run(c, first.id);
    const existing = `IMP-${n}`;
    const before = await db.get(ProductService).lookup(c.scope, existing);
    const preview = await upload(
      c,
      xlsx([
        good(++n, { SKU: 'DUP-1' }),
        good(++n, { SKU: 'dup-1' }),
        good(++n, { SKU: existing, 'Product Name': 'Changed' }),
        good(++n),
      ]),
    );
    expect(preview.totals).toMatchObject({ valid: 1, invalid: 3 });
    expect(preview.issues.duplicateSku).toBe(3);
    expect(await codesOf(c, preview.id, 2)).toEqual(['DUPLICATE_SKU_IN_FILE']);
    expect(await codesOf(c, preview.id, 4)).toEqual(['SKU_EXISTS']);
    await run(c, preview.id);
    const after = await db.get(ProductService).lookup(c.scope, existing);
    expect(after.product).toMatchObject({
      name: before.product.name,
      version: before.product.version,
    });
  });

  it('rejects duplicate barcodes in the file and barcodes in use', async () => {
    const c = await company();
    await run(c, (await upload(c, xlsx([good(++n, { Barcode: 'B-1' })]))).id);
    const preview = await upload(
      c,
      xlsx([
        good(++n, { Barcode: 'B-2' }),
        good(++n, { Barcode: 'b-2' }),
        good(++n, { Barcode: 'B-1' }),
      ]),
    );
    expect(preview.totals).toMatchObject({ valid: 0, invalid: 3 });
    expect(preview.issues.duplicateBarcode).toBe(3);
    expect(await codesOf(c, preview.id, 4)).toEqual(['BARCODE_TAKEN']);
  });

  it('never creates brands, categories or units for names that do not match', async () => {
    const c = await company();
    const preview = await upload(
      c,
      xlsx([
        good(++n, { Brand: 'Acmee' }),
        good(++n, { Category: 'Painn' }),
        good(++n, { 'Base Unit': 'TABLETZ' }),
        good(++n, { Brand: ' acme ', Category: 'PAIN', 'Base Unit': 'tab' }),
      ]),
    );
    expect(preview.issues).toMatchObject({ invalidBrand: 1, invalidCategory: 1, invalidUnit: 1 });
    expect(preview.totals.valid).toBe(1);
    const units = await db.get(UnitService).list(c.scope);
    expect(units.some((u) => u.code === 'TABLETZ')).toBe(false);
  });

  it('reads decimal prices exactly, without floating point', async () => {
    expect(parseMoney('0.1', 2)).toBe(10);
    expect(parseMoney('12.5', 2)).toBe(1250);
    expect(parseMoney('1234567.89', 2)).toBe(123456789);
    expect(parseMoney('12.345', 2)).toBeNull();
    expect(parseMoney('1,200', 2)).toBeNull();
    expect(parseMoney('-1', 2)).toBeNull();
    expect(parseMoney('5', 0)).toBe(5);
    // Excel's double for 0.3, written back as typed.
    expect(numberText('0.30000000000000004')).toBe('0.3');
    const c = await company();
    const preview = await upload(
      c,
      xlsx([good(++n, { 'Selling Price': '12.345' }), good(++n, { 'Selling Price': 'abc' })]),
    );
    expect(preview.issues.invalidPrice).toBe(2);
  });

  it('keeps imports and references within the company', async () => {
    const a = await company();
    const b = await company();
    await db.get(BrandService).create(b.actor, 'OnlyB');
    const preview = await upload(a, xlsx([good(++n, { Brand: 'OnlyB' })]));
    expect(await codesOf(a, preview.id, 2)).toEqual(['NOT_FOUND']);
    expect(await codeOf(imports().get(b.actor.tenant, preview.id))).toBe('NOT_FOUND');
    expect(await codeOf(imports().confirm(b.actor, preview.id))).toBe('NOT_FOUND');
    expect(
      (
        await imports().page(b.actor.tenant, {
          page: 1,
          limit: 10,
          sortBy: 'createdAt',
          sortOrder: 'desc',
        })
      ).total,
    ).toBe(0);
  });

  it('needs catalog.manage, and costs need catalog.costs.read', async () => {
    const c = await company();
    const reader = actorOf(c.scope, [PERMISSION.catalogRead, PERMISSION.catalogCostsRead]);
    expect(await codeOf(upload(c, xlsx([good(++n)]), 'p.xlsx', reader))).toBe('PERMISSION_DENIED');
    expect(await codeOf(imports().template(reader.tenant))).toBe('PERMISSION_DENIED');
    const noCosts = actorOf(c.scope, [PERMISSION.catalogRead, PERMISSION.catalogManage]);
    const preview = await upload(
      c,
      xlsx([good(++n, { 'Purchase Price': '1.00' }), good(++n)]),
      'p.xlsx',
      noCosts,
    );
    expect(await codesOf(c, preview.id, 2)).toEqual(['COSTS_FORBIDDEN']);
    expect(preview.totals.valid).toBe(1);
    // The template leaves cost columns out for such users.
    const sheet = readXlsx(await imports().template(noCosts.tenant), 10);
    expect(sheet[0]).not.toContain('Purchase Price');
    expect(sheet[0]).toEqual(expect.arrayContaining(['SKU', 'Product Name', 'Base Unit']));
  });

  it('imports once, also when confirmed twice at the same time', async () => {
    const c = await company();
    const preview = await upload(c, xlsx([good(++n), good(++n), good(++n)]));
    const [a, b] = await Promise.all([
      imports().confirm(c.actor, preview.id),
      imports().confirm(c.actor, preview.id),
    ]);
    expect([a.status, b.status]).toEqual(['importing', 'importing']);
    await imports().settled(preview.id);
    const again = await imports().confirm(c.actor, preview.id);
    expect(again.status).toBe('completed');
    expect(again.totals).toMatchObject({ imported: 3, failed: 0 });
    const skus = [`IMP-${n - 2}`, `IMP-${n - 1}`, `IMP-${n}`].map((s) => s.toUpperCase());
    expect(await db.get(ProductRepository).existingSkuKeys(c.scope, skus)).toHaveLength(3);
  });

  it('reports rows the catalog refuses while importing, and imports the rest', async () => {
    const c = await company();
    const preview = await upload(c, xlsx([good(++n), good(++n, { SKU: 'TAKEN-LATER' })]));
    expect(preview.totals.valid).toBe(2);
    // Someone creates the same SKU between preview and confirmation.
    await db.get(ProductService).create(
      c.actor,
      {
        name: 'Meanwhile',
        sku: 'TAKEN-LATER',
        genericName: '',
        brandId: null,
        categoryId: null,
        manufacturer: '',
        dosageForm: null,
        strength: '',
        description: '',
        baseUnitId: null,
        taxClassId: null,
        packaging: [],
        currency: null,
      },
      'draft',
    );
    const done = await run(c, preview.id);
    expect(done).toMatchObject({ status: 'completed', totals: { imported: 1, failed: 1 } });
    const failed = (await rowsOf(c, preview.id)).find((r) => r.status === 'failed')!;
    expect(failed.errors[0]).toMatchObject({ column: 'sku', code: 'SKU_TAKEN' });
  });

  it('defuses formulas in the error report', async () => {
    const c = await company();
    const preview = await upload(
      c,
      xlsx([good(++n, { 'Product Name': '=HYPERLINK("http://x")', Brand: '@SUM(1)' })]),
    );
    const lines: string[] = [];
    for await (const row of imports().errorReport(c.actor.tenant, preview.id))
      lines.push(csvRow(row));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(lines[1]).toContain(`"'@SUM(1)"`);
    expect(lines[1]).not.toMatch(/(^|,)"=/);
  });

  it('refuses files that are not what they claim, and hostile workbooks', async () => {
    const c = await company();
    expect(await codeOf(upload(c, Buffer.from('SKU,Name'), 'p.xlsx'))).toBe('IMPORT_FILE_TYPE');
    expect(await codeOf(upload(c, xlsx([good(++n)]), 'p.csv'))).toBe('IMPORT_FILE_TYPE');
    expect(await codeOf(upload(c, Buffer.from('x'), 'p.xls'))).toBe('IMPORT_FILE_TYPE');
    expect(await codeOf(upload(c, Buffer.from([0xff, 0xfe, 0x00, 0x41]), 'p.csv'))).toBe(
      'IMPORT_FILE_INVALID',
    );
    const doctype = writeZip([
      { name: '[Content_Types].xml', content: '<Types/>' },
      {
        name: 'xl/workbook.xml',
        content: '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><workbook/>',
      },
    ]);
    expect(await codeOf(upload(c, doctype))).toBe('IMPORT_FILE_INVALID');
    // A tiny file that would inflate far beyond the limit.
    const bomb = writeZip([
      { name: '[Content_Types].xml', content: '<Types/>' },
      {
        name: 'xl/workbook.xml',
        content: '<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>',
      },
      { name: 'xl/worksheets/sheet1.xml', content: ' '.repeat(45 * 1024 * 1024) },
    ]);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(await codeOf(upload(c, bomb))).toBe('IMPORT_FILE_INVALID');
    const many = csv(Array.from({ length: 5001 }, (_, i) => good(100_000 + i)));
    expect(await codeOf(upload(c, many, 'p.csv'))).toBe('IMPORT_TOO_MANY_ROWS');
  });
});
