import { writeXlsx } from '../../src/common/spreadsheet/xlsx';
import { UserRepository } from '../../src/modules/identity/domain/repositories/user.repository';
import { ProductImportService } from '../../src/modules/catalog/application/product-import.service';
import { AccessCatalogService } from '../../src/modules/tenancy/application/access-catalog.service';
import { createApiContext, createTenant, type ApiContext, type Client } from '../utils/api-context';

const errorOf = (reply: { status: number; body: { error?: { code: string } } }) => [
  reply.status,
  reply.body.error?.code,
];
const bodyOf = (reply: object) => (reply as { body: unknown }).body;
const textOf = (reply: object) => (reply as { text: string }).text;

describe('product import over HTTP', () => {
  let api: ApiContext;
  let owner: Client;
  let other: Client;
  let cashier: Client;
  let platform: Client;

  const file = (rows: string[][]) =>
    writeXlsx([
      {
        name: 'Products',
        rows: [['SKU', 'Product Name', 'Base Unit', 'Selling Price', 'Status'], ...rows],
      },
    ]);

  beforeAll(async () => {
    api = await createApiContext();
    owner = await api.user('import-owner@example.test');
    other = await api.user('import-other@example.test');
    await createTenant(owner, 'import-a');
    await createTenant(other, 'import-b');
    await owner.put('/tenant/settings', {
      currency: 'PKR',
      timeZone: 'UTC',
      pricesIncludeTax: false,
      taxRounding: 'line',
    });
    cashier = await api.join(owner, 'import-cashier@example.test', 'cashier');
    const users = api.app.get<UserRepository>(UserRepository, { strict: false });
    platform = await api.user('import-root@example.test');
    const role = await api.app.get(AccessCatalogService).ensureSuperAdminRole();
    await users.addPlatformRole((await users.findByEmail('import-root@example.test'))!.id, role.id);
  });
  afterAll(() => api.close());

  it('uploads, previews, confirms and reports, for catalog managers only', async () => {
    const template = await owner.get('/tenant/product-imports/template');
    expect(template.status).toBe(200);
    expect(template.headers['content-type']).toContain('spreadsheetml');

    const upload = await owner.upload(
      '/tenant/product-imports',
      'file',
      file([
        ['E2E-1', 'Cetirizine', 'TAB', '3.25', 'draft'],
        ['E2E-2', '=1+1', 'NOPE', '1', 'draft'],
      ]),
      'products.xlsx',
    );
    expect(upload.status).toBe(201);
    const id = upload.body.data.id as string;
    expect(upload.body.data).toMatchObject({
      status: 'validated',
      totals: { rows: 2, valid: 1, invalid: 1 },
      issues: { invalidUnit: 1 },
    });
    const invalid = await owner.get(`/tenant/product-imports/${id}/rows?status=invalid`);
    expect(invalid.body.data[0]).toMatchObject({ rowNumber: 3, errors: [{ column: 'baseUnit' }] });

    // Nobody else reaches it: another company, a cashier, the platform admin.
    expect((await other.get(`/tenant/product-imports/${id}`)).status).toBe(404);
    expect(errorOf(await other.post(`/tenant/product-imports/${id}/confirm`))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    expect((await cashier.get(`/tenant/product-imports/${id}`)).status).toBe(403);
    expect(
      (await cashier.upload('/tenant/product-imports', 'file', file([]), 'p.xlsx')).status,
    ).toBe(403);
    expect((await platform.get('/tenant/product-imports/template')).status).toBe(403);

    const confirm = await owner.post(`/tenant/product-imports/${id}/confirm`);
    expect(confirm.status).toBe(202);
    await api.app.get(ProductImportService).settled(id);
    const result = await owner.get(`/tenant/product-imports/${id}`);
    expect(result.body.data).toMatchObject({
      status: 'completed',
      totals: { imported: 1, invalid: 1, failed: 0 },
    });
    const found = await owner.get('/tenant/products/lookup?code=E2E-1');
    expect(found.body.data.product.packaging[0]).toMatchObject({ price: 325 });

    const report = await owner.get(`/tenant/product-imports/${id}/errors`);
    expect(report.headers['content-type']).toContain('text/csv');
    expect(textOf(report)).toContain(`"'=1+1"`);
    // Quotes inside a cell are doubled.
    expect(textOf(report)).toContain('Base Unit: No unit ""NOPE"" exists');
  });

  it('refuses unsupported and oversized files', async () => {
    const xls = await owner.upload('/tenant/product-imports', 'file', Buffer.from('x'), 'a.xls');
    expect(errorOf(xls)).toEqual([400, 'IMPORT_FILE_TYPE']);
    const big = Buffer.alloc(5 * 1024 * 1024 + 10, 0x41);
    expect((await owner.upload('/tenant/product-imports', 'file', big, 'a.csv')).status).toBe(413);
    expect(bodyOf(await owner.post('/tenant/product-imports'))).toMatchObject({
      error: { code: 'IMPORT_FILE_REQUIRED' },
    });
    const template = await owner.get('/tenant/product-imports/template');
    expect(template.headers['content-disposition']).toContain('product-import-template.xlsx');
  });
});
