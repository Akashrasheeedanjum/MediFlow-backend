import { Injectable, Logger } from '@nestjs/common';
import { CsvError, decodeCsv, parseCsv, type CsvValue } from '../../../common/spreadsheet/csv';
import { readXlsx, SheetError, writeXlsx, type SheetSpec } from '../../../common/spreadsheet/xlsx';
import { isZip } from '../../../common/spreadsheet/zip';
import { conflict, DomainError, forbidden, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { CustomFieldValuesService } from '../../custom-fields/application/custom-field-values.service';
import type { CustomFieldDefinition } from '../../custom-fields/domain/definition';
import { SettingsService } from '../../settings/application/settings.service';
import { TaxClassService } from '../../settings/application/tax-class.service';
import { currencyDigits } from '../../settings/domain/company-settings';
import { BrandRepository, type Brand } from '../domain/brand';
import { CategoryRepository, type Category } from '../domain/category';
import { DOSAGE_FORMS, ProductCodeRepository, ProductRepository } from '../domain/product';
import {
  checkRow,
  customHeader,
  IMPORT_COLUMNS,
  IMPORT_LIMITS,
  mapHeader,
  ProductImportRepository,
  ProductImportRowRepository,
  type ImportReferences,
  type ImportRow,
  type ImportRowStatus,
  type ImportTotals,
  type ProductImport,
  type RowError,
  type RowValues,
} from '../domain/product-import';
import { UnitRepository } from '../domain/unit';
import { maySeeCosts, ProductService } from './product.service';

export interface UploadedFile {
  readonly originalName: string;
  readonly buffer: Buffer;
}

const LEASE_MS = 2 * 60_000;

const invalidFile = (code: string, message: string, details?: unknown) =>
  new DomainError('validation', code, message, details);

/** Which preview counter a problem belongs to. Rows are counted once per counter. */
function issueKind(error: RowError): string {
  const { column, code } = error;
  if (code === 'DUPLICATE_SKU_IN_FILE' || code === 'SKU_EXISTS') return 'duplicateSku';
  if (/BARCODE/.test(code) && code !== 'BARCODE_INVALID') return 'duplicateBarcode';
  if (code === 'REQUIRED' || code === 'REQUIRED_FOR_ACTIVE') return 'missingRequired';
  if (column.startsWith('cf:')) return 'invalidCustomField';
  if (column === 'category') return 'invalidCategory';
  if (column === 'brand') return 'invalidBrand';
  if (column === 'baseUnit' || column === 'packUnit') return 'invalidUnit';
  if (column === 'taxClass') return 'invalidTaxClass';
  if (/Price$/.test(column)) return 'invalidPrice';
  return 'other';
}

export const ISSUE_KINDS = [
  'duplicateSku',
  'duplicateBarcode',
  'missingRequired',
  'invalidCategory',
  'invalidBrand',
  'invalidUnit',
  'invalidTaxClass',
  'invalidPrice',
  'invalidCustomField',
  'other',
] as const;

/**
 * Bulk import of product master data (D-35, import). A file is read and every row checked
 * against the catalog rules; nothing is created until the preview is confirmed. Each product is
 * then created through ProductService, in its own transaction together with the mark on its row,
 * so a row is never imported twice and a product never exists without its row knowing it.
 * Existing products are never changed; stock, batches and expiry are not imported.
 */
@Injectable()
export class ProductImportService {
  private readonly logger = new Logger(ProductImportService.name);
  /** Imports running in this process, so tests and shutdown can wait for them. */
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    private readonly imports: ProductImportRepository,
    private readonly rows: ProductImportRowRepository,
    private readonly products: ProductService,
    private readonly productRecords: ProductRepository,
    private readonly codes: ProductCodeRepository,
    private readonly brands: BrandRepository,
    private readonly categories: CategoryRepository,
    private readonly units: UnitRepository,
    private readonly taxClasses: TaxClassService,
    private readonly settings: SettingsService,
    private readonly customFields: CustomFieldValuesService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  /** The API checks this route already; the service checks again (never trust one layer). */
  private assertMayImport(access: TenantAccess) {
    if (!access.isOwner && !access.permissions.has(PERMISSION.catalogManage)) {
      throw forbidden('PERMISSION_DENIED', 'Importing products needs catalog.manage company-wide');
    }
  }

  async references(access: TenantAccess): Promise<ImportReferences> {
    const scope = access.scope;
    const brands: Brand[] = [];
    for (let page = 1; ; page++) {
      const found = await this.brands.page(
        scope,
        { page, limit: 100, sortBy: 'name', sortOrder: 'asc' },
        {},
      );
      brands.push(...found.items);
      if (page * 100 >= found.total) break;
    }
    const [categories, units, taxClasses, fields, settings] = await Promise.all([
      this.categories.list(scope),
      this.units.list(scope),
      this.taxClasses.list(scope),
      this.customFields.definitions(scope, 'product'),
      this.settings.get(scope),
    ]);
    return {
      brands,
      categories,
      units,
      taxClasses,
      fields,
      currency: settings.currency,
      digits: settings.currency ? currencyDigits(settings.currency) : 2,
      mayEditCosts: maySeeCosts(access),
    };
  }

  // Upload and preview

  async upload(actor: TenantActor, file: UploadedFile): Promise<ProductImport> {
    this.assertMayImport(actor.tenant);
    const { sheet, fileType } = this.read(file);
    const header = (sheet[0] ?? []).map((cell) => cell.trim());
    const refs = await this.references(actor.tenant);
    const map = mapHeader(header, refs.fields);
    if (map.missing.length > 0) {
      throw invalidFile(
        'IMPORT_COLUMNS_MISSING',
        `Required columns are missing: ${map.missing.map((k) => IMPORT_COLUMNS.find((c) => c.key === k)!.header).join(', ')}`,
        map.missing.map((column) => ({ column, code: 'MISSING' })),
      );
    }
    if (map.duplicates.length > 0) {
      throw invalidFile(
        'IMPORT_COLUMNS_DUPLICATE',
        `These columns appear twice: ${map.duplicates.join(', ')}`,
      );
    }

    const data: { rowNumber: number; values: RowValues }[] = [];
    sheet.forEach((cells, index) => {
      if (index === 0 || cells.every((cell) => !cell?.trim())) return;
      const values: Record<string, string> = {};
      for (const [key, column] of map.columns) values[key] = (cells[column] ?? '').trim();
      for (const [key, column] of map.custom) values[`cf:${key}`] = (cells[column] ?? '').trim();
      data.push({ rowNumber: index + 1, values });
    });
    if (data.length === 0) throw invalidFile('IMPORT_EMPTY', 'The file has no data rows');
    if (data.length > IMPORT_LIMITS.rows) {
      throw invalidFile('IMPORT_TOO_MANY_ROWS', `At most ${IMPORT_LIMITS.rows} rows per file`);
    }

    const checked = await this.checkAll(actor.tenant.scope, data, refs);
    const issues: Record<string, number> = Object.fromEntries(ISSUE_KINDS.map((k) => [k, 0]));
    for (const row of checked) {
      for (const kind of new Set(row.errors.map(issueKind))) issues[kind]! += 1;
    }
    const valid = checked.filter((r) => r.status === 'valid').length;
    const totals: ImportTotals = {
      rows: checked.length,
      valid,
      invalid: checked.length - valid,
      imported: 0,
      failed: 0,
    };
    const columns = [
      ...IMPORT_COLUMNS.filter((c) => map.columns.has(c.key)).map((c) => c.key as string),
      ...[...map.custom.keys()].map((key) => `cf:${key}`),
    ];
    const created = await this.transactions.run(async () => {
      const record = await this.imports.create(actor.tenant.scope, {
        fileName: file.originalName.slice(0, 255),
        fileType,
        status: 'validated',
        totals,
        issues,
        columns,
        ignoredColumns: map.ignored.slice(0, 50),
        createdBy: actor.userId,
      });
      await this.rows.insertMany(actor.tenant.scope, record.id, checked);
      const entry = auditEntry(actor, 'product-import.uploaded', 'product-import', record.id, {
        fileName: record.fileName,
        rows: totals.rows,
        valid: totals.valid,
        invalid: totals.invalid,
      });
      await this.audit.recordTenant(actor.tenant.scope, entry);
      return record;
    });
    return created;
  }

  /** The file's rows of cells. Type by content, and the name must agree. */
  private read(file: UploadedFile): { sheet: string[][]; fileType: 'xlsx' | 'csv' } {
    const name = file.originalName.toLowerCase();
    const extension = name.endsWith('.xlsx') ? 'xlsx' : name.endsWith('.csv') ? 'csv' : null;
    if (!extension) throw invalidFile('IMPORT_FILE_TYPE', 'Upload an .xlsx or .csv file');
    if (file.buffer.length === 0) throw invalidFile('IMPORT_EMPTY', 'The file is empty');
    if (file.buffer.length > IMPORT_LIMITS.fileBytes) {
      throw invalidFile('IMPORT_TOO_LARGE', 'The file is larger than 5 MB');
    }
    const zip = isZip(file.buffer);
    // Old .xls files (OLE) and other binaries are refused, whatever their name says.
    if (extension === 'xlsx' && !zip) {
      throw invalidFile('IMPORT_FILE_TYPE', 'This is not an .xlsx file. Save it as Excel Workbook');
    }
    if (extension === 'csv' && zip) {
      throw invalidFile('IMPORT_FILE_TYPE', 'This is not a CSV file');
    }
    try {
      if (extension === 'xlsx') {
        return { sheet: readXlsx(file.buffer, IMPORT_LIMITS.rows), fileType: 'xlsx' };
      }
      return {
        sheet: parseCsv(decodeCsv(file.buffer), IMPORT_LIMITS.rows + 1000),
        fileType: 'csv',
      };
    } catch (error) {
      if (error instanceof SheetError || error instanceof CsvError) {
        if (/Too many rows/.test(error.message)) {
          throw invalidFile('IMPORT_TOO_MANY_ROWS', `At most ${IMPORT_LIMITS.rows} rows per file`);
        }
        throw invalidFile('IMPORT_FILE_INVALID', `The file cannot be read: ${error.message}`);
      }
      throw error;
    }
  }

  /** Every row against the catalog, the other rows and the company's existing products. */
  private async checkAll(
    scope: TenantScope,
    data: readonly { rowNumber: number; values: RowValues }[],
    refs: ImportReferences,
  ): Promise<Omit<ImportRow, 'id'>[]> {
    const results = data.map(({ rowNumber, values }) => {
      const { product, errors } = checkRow(values, refs);
      if (product) {
        const custom = this.customFields.check(refs.fields, product.input.customFields);
        if (!custom.ok) {
          for (const issue of custom.issues) {
            errors.push({ column: `cf:${issue.key}`, code: issue.code, message: issue.message });
          }
        }
      }
      return { rowNumber, values, errors };
    });

    const skuKey = (values: RowValues) => (values.sku ?? '').trim().toUpperCase();
    const bySku = new Map<string, number[]>();
    const byCode = new Map<string, { row: number; column: string }[]>();
    for (const r of results) {
      const key = skuKey(r.values);
      if (key) bySku.set(key, [...(bySku.get(key) ?? []), r.rowNumber]);
      for (const column of ['barcode', 'packBarcode']) {
        const code = (r.values[column] ?? '').trim().toUpperCase();
        if (code) byCode.set(code, [...(byCode.get(code) ?? []), { row: r.rowNumber, column }]);
      }
    }
    const existingSkus = new Set<string>();
    const existingCodes = new Set<string>();
    const skus = [...bySku.keys()];
    const codes = [...byCode.keys()];
    for (let at = 0; at < skus.length; at += 1000) {
      for (const k of await this.productRecords.existingSkuKeys(scope, skus.slice(at, at + 1000))) {
        existingSkus.add(k);
      }
    }
    for (let at = 0; at < codes.length; at += 1000) {
      for (const c of await this.codes.existingCodes(scope, codes.slice(at, at + 1000))) {
        existingCodes.add(c);
      }
    }
    for (const r of results) {
      const key = skuKey(r.values);
      const same = (bySku.get(key) ?? []).filter((n) => n !== r.rowNumber);
      if (key && same.length > 0) {
        r.errors.push({
          column: 'sku',
          code: 'DUPLICATE_SKU_IN_FILE',
          message: `The SKU appears more than once in the file (also row ${same.join(', ')}). None of these rows is imported`,
        });
      }
      if (key && existingSkus.has(key)) {
        r.errors.push({
          column: 'sku',
          code: 'SKU_EXISTS',
          message: 'A product with this SKU exists already. Existing products are not changed',
        });
      }
      for (const column of ['barcode', 'packBarcode']) {
        const code = (r.values[column] ?? '').trim().toUpperCase();
        if (!code) continue;
        const others = (byCode.get(code) ?? []).filter(
          (o) => o.row !== r.rowNumber || o.column !== column,
        );
        if (others.some((o) => o.row !== r.rowNumber)) {
          r.errors.push({
            column,
            code: 'DUPLICATE_BARCODE_IN_FILE',
            message: `The barcode appears more than once in the file (also row ${[...new Set(others.map((o) => o.row))].join(', ')})`,
          });
        }
        if (existingCodes.has(code)) {
          r.errors.push({
            column,
            code: 'BARCODE_TAKEN',
            message: 'This barcode belongs to another product already',
          });
        }
      }
    }
    return results.map((r) => ({
      rowNumber: r.rowNumber,
      status: r.errors.length === 0 ? 'valid' : 'invalid',
      values: r.values,
      errors: r.errors,
      productId: null,
    }));
  }

  async get(access: TenantAccess, id: string): Promise<ProductImport> {
    this.assertMayImport(access);
    const found = await this.imports.findById(access.scope, id);
    if (!found) throw notFound('Product import');
    return found;
  }

  page(access: TenantAccess, query: PageQuery<'createdAt'>): Promise<Page<ProductImport>> {
    this.assertMayImport(access);
    return this.imports.page(access.scope, query);
  }

  async rowPage(
    access: TenantAccess,
    id: string,
    query: PageQuery<'rowNumber'>,
    statuses?: readonly ImportRowStatus[],
  ): Promise<Page<ImportRow>> {
    await this.get(access, id);
    return this.rows.page(access.scope, id, query, statuses);
  }

  // Confirmation and import

  /**
   * Starts the import of the valid rows. Repeating it, also at the same time, never starts a
   * second run: the import is claimed by one conditional write. A run that stopped (server
   * restart, database failure) can be resumed by confirming again once its lease has run out;
   * rows already imported are skipped.
   */
  async confirm(actor: TenantActor, id: string): Promise<ProductImport> {
    const current = await this.get(actor.tenant, id);
    if (current.status === 'completed') return current;
    if (current.totals.valid === 0) {
      throw conflict('IMPORT_NOTHING_TO_IMPORT', 'No row of this file can be imported');
    }
    const now = new Date();
    const claimed = await this.imports.acquire(
      actor.tenant.scope,
      id,
      actor.userId,
      new Date(now.getTime() + LEASE_MS),
      now,
    );
    if (!claimed) return this.get(actor.tenant, id);
    const entry = auditEntry(actor, 'product-import.confirmed', 'product-import', id, {
      fileName: claimed.fileName,
      resumed: current.status !== 'validated',
    });
    await this.audit.recordTenant(actor.tenant.scope, entry);
    const run = this.process(actor, claimed).finally(() => this.running.delete(id));
    this.running.set(id, run);
    return claimed;
  }

  /** Resolves when the import running in this process has stopped. */
  async settled(id: string): Promise<void> {
    await this.running.get(id);
  }

  private async process(actor: TenantActor, record: ProductImport): Promise<void> {
    const scope = actor.tenant.scope;
    try {
      for (;;) {
        const chunk = await this.rows.pending(scope, record.id, IMPORT_LIMITS.chunk);
        if (chunk.length === 0) break;
        // References are read again per chunk: the catalog may change while the import runs.
        const refs = await this.references(actor.tenant);
        for (const row of chunk) await this.importRow(actor, row, refs);
        await this.imports.renew(scope, record.id, new Date(Date.now() + LEASE_MS));
      }
      const finished = await this.finish(actor, record.id, 'completed', null);
      const entry = auditEntry(actor, 'product-import.completed', 'product-import', record.id, {
        fileName: record.fileName,
        imported: finished.totals.imported,
        failed: finished.totals.failed,
        invalid: finished.totals.invalid,
      });
      await this.audit.recordTenant(scope, entry);
    } catch (error) {
      this.logger.error(`Product import ${record.id} stopped`, error as Error);
      await this.finish(
        actor,
        record.id,
        'failed',
        'The import stopped before all rows were processed. Confirm again to continue; imported rows are kept and not repeated',
      ).catch(() => undefined);
    }
  }

  /** One row: checked again against the catalog as it is now, then created with its mark. */
  private async importRow(actor: TenantActor, row: ImportRow, refs: ImportReferences) {
    const scope = actor.tenant.scope;
    const { product, errors } = checkRow(row.values, refs);
    if (!product) {
      await this.rows.markFailed(scope, row.id, errors);
      return;
    }
    try {
      await this.products.create(actor, product.input, product.status, (created) =>
        this.rows.markImported(scope, row.id, created.id),
      );
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      // The catalog refused it, for example an SKU or barcode taken since the preview.
      const column = /SKU/.test(error.code)
        ? 'sku'
        : /BARCODE/.test(error.code)
          ? 'barcode'
          : /CUSTOM_FIELD/.test(error.code)
            ? 'cf:'
            : 'row';
      await this.rows.markFailed(scope, row.id, [
        { column, code: error.code, message: error.message },
      ]);
    }
  }

  private async finish(
    actor: TenantActor,
    id: string,
    status: 'completed' | 'failed',
    failure: string | null,
  ): Promise<ProductImport> {
    const scope = actor.tenant.scope;
    const counts = await this.rows.count(scope, id);
    const totals: ImportTotals = {
      rows: counts.valid + counts.invalid + counts.imported + counts.failed,
      valid: counts.valid + counts.imported + counts.failed,
      invalid: counts.invalid,
      imported: counts.imported,
      failed: counts.failed,
    };
    const done = await this.imports.finish(scope, id, status, totals, failure);
    if (!done) throw notFound('Product import');
    return done;
  }

  // Error report and template

  /**
   * Rows that were not imported (invalid in the preview, or failed while importing), with the
   * problems and the original values, so the file can be fixed and uploaded again. Written as
   * CSV by the controller, which defuses formulas.
   */
  async *errorReport(access: TenantAccess, id: string): AsyncGenerator<CsvValue[]> {
    const record = await this.get(access, id);
    const fields = await this.customFields.definitions(access.scope, 'product');
    const header = (key: string) => {
      if (key.startsWith('cf:')) {
        const field = fields.find((f) => `cf:${f.key}` === key);
        return field ? customHeader(field) : key;
      }
      return IMPORT_COLUMNS.find((c) => c.key === key)?.header ?? key;
    };
    yield ['Row', 'Status', 'Problems', ...record.columns.map(header)];
    for (let page = 1; ; page++) {
      const found = await this.rows.page(
        access.scope,
        id,
        { page, limit: 500, sortBy: 'rowNumber', sortOrder: 'asc' },
        ['invalid', 'failed'],
      );
      for (const row of found.items) {
        yield [
          row.rowNumber,
          row.status === 'invalid' ? 'Not imported (invalid)' : 'Failed while importing',
          row.errors.map((e) => `${header(e.column)}: ${e.message}`).join('; '),
          ...record.columns.map((key) => row.values[key] ?? ''),
        ];
      }
      if (page * 500 >= found.total) break;
    }
  }

  /** The template for this company: its custom fields, units, tax classes and categories. */
  async template(access: TenantAccess): Promise<Buffer> {
    this.assertMayImport(access);
    const refs = await this.references(access);
    const columns = IMPORT_COLUMNS.filter((c) => refs.mayEditCosts || !c.cost);
    const custom = refs.fields.filter((f) => f.status === 'active');
    const activeUnits = refs.units.filter((u) => u.status === 'active');
    const activeCategories = refs.categories.filter((c) => c.status === 'active');
    const path = (c: Category) =>
      [
        ...c.ancestorIds.map((id) => refs.categories.find((x) => x.id === id)?.name ?? ''),
        c.name,
      ].join(' > ');
    const sample: Record<string, string> = Object.fromEntries(
      columns.map((c) => [c.key, c.example]),
    );
    if (activeUnits.length > 0 && !activeUnits.some((u) => u.code === 'TAB')) {
      sample.baseUnit = activeUnits[0]!.code;
      sample.packUnit = '';
      sample.packFactor = '';
    }
    sample.category = activeCategories[0] ? path(activeCategories[0]) : '';
    sample.brand = refs.brands.find((b) => b.status === 'active')?.name ?? '';
    sample.sku = 'SAMPLE-0001';

    const products: SheetSpec = {
      name: 'Products',
      header: true,
      rows: [
        [...columns.map((c) => c.header), ...custom.map(customHeader)],
        [...columns.map((c) => sample[c.key] ?? ''), ...custom.map(() => '')],
      ],
      widths: [...columns.map((c) => Math.max(14, c.header.length + 4)), ...custom.map(() => 22)],
      textColumns: columns.flatMap((c, i) => (c.text ? [i] : [])),
    };
    const fieldHelp = (f: CustomFieldDefinition) => {
      const options = f.options.filter((o) => o.status === 'active').map((o) => o.label);
      const kind: Record<string, string> = {
        boolean: 'yes or no',
        date: 'a date as YYYY-MM-DD',
        date_time: 'date and time as ISO 8601 with time zone',
        number: 'a whole number',
        decimal: 'a number with a dot for decimals',
        select: `one of: ${options.join(', ')}`,
        multi_select: `some of, separated by ";": ${options.join(', ')}`,
      };
      return `Custom field (${f.type}): ${kind[f.type] ?? 'text'}.${f.description ? ` ${f.description}` : ''}`;
    };
    const instructions: SheetSpec = {
      name: 'Instructions',
      header: true,
      widths: [24, 12, 100, 20],
      rows: [
        ['Column', 'Required', 'How to fill it', 'Example'],
        ...columns.map((c) => [c.header, c.required ? 'Required' : 'Optional', c.help, c.example]),
        ...custom.map((f) => [
          customHeader(f),
          f.required ? 'Required' : 'Optional',
          fieldHelp(f),
          '',
        ]),
        [],
        [
          'Rules',
          '',
          `Keep the header row. Delete the sample row (SAMPLE-0001) before importing. At most ${IMPORT_LIMITS.rows} rows and 5 MB per file, .xlsx or .csv (UTF-8).`,
          '',
        ],
        [
          '',
          '',
          'Existing products are never changed: a row whose SKU or barcode exists already is refused. Rows with problems are not imported; the others are, after you confirm the preview.',
          '',
        ],
        [
          '',
          '',
          `Amounts are in ${refs.currency ?? 'the company currency (choose it in the settings first)'}, with a dot for decimals and at most ${refs.digits} decimals.`,
          '',
        ],
        [
          '',
          '',
          'Brands, categories, units and tax classes must exist and be active; they are never created by an import. Stock, batches and expiry dates are not imported here: use opening stock.',
          '',
        ],
      ],
    };
    const reference: SheetSpec = {
      name: 'Reference',
      header: true,
      widths: [28, 34, 14],
      rows: [
        ['Units: code', 'Unit name', ''],
        ...activeUnits.map((u) => [u.code, u.name, '']),
        [],
        ['Tax classes: code', 'Name', 'Rate %'],
        ...refs.taxClasses
          .filter((t) => t.status === 'active')
          .map((t) => [t.code, t.name + (t.isDefault ? ' (default)' : ''), t.rate / 100]),
        [],
        ['Categories', '', ''],
        ...activeCategories.map((c) => [path(c), '', '']),
        [],
        ['Brands', '', ''],
        ...refs.brands.filter((b) => b.status === 'active').map((b) => [b.name, '', '']),
        [],
        ['Dosage forms', '', ''],
        ...DOSAGE_FORMS.map((d) => [d, '', '']),
      ],
    };
    return writeXlsx([products, instructions, reference]);
  }
}
