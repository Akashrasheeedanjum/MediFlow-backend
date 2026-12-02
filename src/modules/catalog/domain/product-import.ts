import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { CustomFieldDefinition } from '../../custom-fields/domain/definition';
import type { TaxClass } from '../../settings/domain/tax';
import type { Brand } from './brand';
import type { Category } from './category';
import { nameKey } from './common';
import {
  activationIssues,
  BARCODE_PATTERN,
  DOSAGE_FORMS,
  MAX_AMOUNT,
  mergePackaging,
  normalizeBarcode,
  PRODUCT_TEXT,
  SKU_PATTERN,
  type DosageForm,
  type PackagingInput,
} from './product';
import { MAX_FACTOR } from './quantity';
import type { Unit } from './unit';

/** Product master data from a spreadsheet. Stock, batches and expiry are never imported here. */
export const IMPORT_LIMITS = {
  /** Data rows, header excluded. */
  rows: 5000,
  /** Upload size in bytes. */
  fileBytes: 5 * 1024 * 1024,
  /** Rows created per chunk while importing. */
  chunk: 50,
} as const;

export type ImportColumnKey =
  | 'sku'
  | 'name'
  | 'genericName'
  | 'brand'
  | 'category'
  | 'manufacturer'
  | 'dosageForm'
  | 'strength'
  | 'baseUnit'
  | 'taxClass'
  | 'barcode'
  | 'sellingPrice'
  | 'purchasePrice'
  | 'packUnit'
  | 'packFactor'
  | 'packBarcode'
  | 'packSellingPrice'
  | 'packPurchasePrice'
  | 'tracksBatches'
  | 'status'
  | 'description';

export interface ImportColumn {
  readonly key: ImportColumnKey;
  readonly header: string;
  readonly required: boolean;
  /** Needs `catalog.costs.read`. */
  readonly cost?: boolean;
  /** Kept as text in the template, so Excel keeps leading zeros and long numbers. */
  readonly text?: boolean;
  readonly help: string;
  readonly example: string;
  readonly aliases?: readonly string[];
}

export const IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: 'sku',
    header: 'SKU',
    required: true,
    text: true,
    help: 'Unique per company, ignoring case. 1 to 40 letters, digits, ".", "_", "-" or "/". An SKU that exists already is refused: existing products are never changed.',
    example: 'PAN-500-TAB',
  },
  {
    key: 'name',
    header: 'Product Name',
    required: true,
    help: 'Up to 150 characters.',
    example: 'Panadol 500 mg',
    aliases: ['name'],
  },
  {
    key: 'genericName',
    header: 'Generic Name',
    required: false,
    help: 'Products with the same generic name are shown as variants.',
    example: 'Paracetamol',
    aliases: ['generic'],
  },
  {
    key: 'brand',
    header: 'Brand',
    required: false,
    help: 'The name of an active brand, exactly as in MediFlow (case does not matter). New brands are not created.',
    example: 'Panadol',
  },
  {
    key: 'category',
    header: 'Category',
    required: false,
    help: 'The name of an active category, or its path such as "Medicines > Pain relief" when the name exists twice. Required when Status is active.',
    example: 'Pain relief',
  },
  {
    key: 'manufacturer',
    header: 'Manufacturer',
    required: false,
    help: 'Free text, up to 150 characters.',
    example: 'GSK',
  },
  {
    key: 'dosageForm',
    header: 'Dosage Form',
    required: false,
    help: `One of: ${DOSAGE_FORMS.join(', ')}.`,
    example: 'tablet',
  },
  {
    key: 'strength',
    header: 'Strength',
    required: false,
    help: 'Free text, up to 50 characters, for example "500 mg".',
    example: '500 mg',
  },
  {
    key: 'baseUnit',
    header: 'Base Unit',
    required: true,
    help: 'Code or name of an active unit (see the Reference sheet). Quantities are counted in it.',
    example: 'TAB',
    aliases: ['unit'],
  },
  {
    key: 'taxClass',
    header: 'Tax Class',
    required: false,
    help: 'Code or name of an active tax class. Empty: the company default.',
    example: '',
    aliases: ['tax'],
  },
  {
    key: 'barcode',
    header: 'Barcode',
    required: false,
    text: true,
    help: 'Barcode of the base unit. Unique in the company; capitals, digits, "." and "-". Format the column as text.',
    example: '8961234567890',
  },
  {
    key: 'sellingPrice',
    header: 'Selling Price',
    required: false,
    help: 'Price of one base unit in the company currency, with a dot for decimals, for example 5.50. Required when Status is active.',
    example: '5.50',
    aliases: ['price'],
  },
  {
    key: 'purchasePrice',
    header: 'Purchase Price',
    required: false,
    cost: true,
    help: 'Reference purchase cost of one base unit. Needs the permission to see costs.',
    example: '3.20',
    aliases: ['cost'],
  },
  {
    key: 'packUnit',
    header: 'Pack Unit',
    required: false,
    help: 'Optional second packaging level, for example BOX: code or name of an active unit.',
    example: 'BOX',
  },
  {
    key: 'packFactor',
    header: 'Units per Pack',
    required: false,
    help: 'How many base units one pack holds: a whole number from 2 to 100000. Required with Pack Unit.',
    example: '100',
    aliases: ['pack factor', 'factor'],
  },
  {
    key: 'packBarcode',
    header: 'Pack Barcode',
    required: false,
    text: true,
    help: 'Barcode of the pack.',
    example: '',
  },
  {
    key: 'packSellingPrice',
    header: 'Pack Selling Price',
    required: false,
    help: 'Price of one pack; empty if packs are not sold as a whole.',
    example: '500.00',
  },
  {
    key: 'packPurchasePrice',
    header: 'Pack Purchase Price',
    required: false,
    cost: true,
    help: 'Reference purchase cost of one pack. Needs the permission to see costs.',
    example: '300.00',
  },
  {
    key: 'tracksBatches',
    header: 'Tracks Batches',
    required: false,
    help: 'yes or no. Empty: yes. With batches, every stock line needs a batch number and expiry.',
    example: 'yes',
    aliases: ['batches', 'batch tracking'],
  },
  {
    key: 'status',
    header: 'Status',
    required: false,
    help: 'active or draft. Empty: active. An active product needs a category and a selling price.',
    example: 'active',
  },
  {
    key: 'description',
    header: 'Description',
    required: false,
    help: 'Up to 2000 characters.',
    example: 'Pain and fever relief.',
  },
];

/** Header text of a custom field column: its label with the key, for example "Storage (cf:storage)". */
export const customHeader = (field: Pick<CustomFieldDefinition, 'label' | 'key'>) =>
  `${field.label} (cf:${field.key})`;

const headerKey = (text: string) =>
  text
    .toLowerCase()
    .replace(/\(required\)|\*/g, '')
    .replace(/[^a-z0-9]/g, '');

export interface HeaderMap {
  /** Spreadsheet column index of each known column. */
  readonly columns: ReadonlyMap<ImportColumnKey, number>;
  /** Custom field key per column index. */
  readonly custom: ReadonlyMap<string, number>;
  readonly ignored: readonly string[];
  readonly missing: readonly ImportColumnKey[];
  readonly duplicates: readonly string[];
}

export function mapHeader(
  header: readonly string[],
  fields: readonly CustomFieldDefinition[],
): HeaderMap {
  const known = new Map<string, ImportColumnKey>();
  for (const column of IMPORT_COLUMNS) {
    for (const name of [column.header, column.key, ...(column.aliases ?? [])]) {
      known.set(headerKey(name), column.key);
    }
  }
  const active = new Set(fields.filter((f) => f.status === 'active').map((f) => f.key));
  const columns = new Map<ImportColumnKey, number>();
  const custom = new Map<string, number>();
  const ignored: string[] = [];
  const duplicates: string[] = [];
  header.forEach((raw, index) => {
    const text = raw.trim();
    if (!text) return;
    const cf = /\(?\s*cf:([a-z][a-z0-9_]*)\s*\)?\s*$/i.exec(text)?.[1];
    if (cf) {
      if (!active.has(cf)) ignored.push(text);
      else if (custom.has(cf)) duplicates.push(text);
      else custom.set(cf, index);
      return;
    }
    const key = known.get(headerKey(text));
    if (!key) ignored.push(text);
    else if (columns.has(key)) duplicates.push(text);
    else columns.set(key, index);
  });
  const missing = IMPORT_COLUMNS.filter((c) => c.required && !columns.has(c.key)).map((c) => c.key);
  return { columns, custom, ignored, missing, duplicates };
}

export type RowValues = Readonly<Record<string, string>>;

/** One problem of a row, at a column key (or a custom field as "cf:key"). */
export interface RowError {
  readonly column: string;
  readonly code: string;
  readonly message: string;
}

/** What the rows are checked against: the company's catalog at this moment. */
export interface ImportReferences {
  readonly brands: readonly Brand[];
  readonly categories: readonly Category[];
  readonly units: readonly Unit[];
  readonly taxClasses: readonly TaxClass[];
  readonly fields: readonly CustomFieldDefinition[];
  /** The company currency; null when none has been chosen yet. */
  readonly currency: string | null;
  readonly digits: number;
  readonly mayEditCosts: boolean;
}

/** The product a valid row creates. */
export interface RowProduct {
  readonly sku: string;
  readonly status: 'draft' | 'active';
  readonly input: {
    readonly name: string;
    readonly sku: string;
    readonly genericName: string;
    readonly brandId: string | null;
    readonly categoryId: string | null;
    readonly manufacturer: string;
    readonly dosageForm: DosageForm | null;
    readonly strength: string;
    readonly description: string;
    readonly baseUnitId: string | null;
    readonly taxClassId: string | null;
    readonly tracksBatches: boolean;
    readonly packaging: readonly PackagingInput[];
    readonly currency: string | null;
    readonly customFields: Record<string, unknown>;
  };
  /** Barcodes in comparison form, for duplicate checks. */
  readonly barcodes: readonly string[];
}

const MONEY = /^\d{1,13}(\.\d+)?$/;

/**
 * A decimal amount as an integer in minor units, by string arithmetic only, so 0.1 + 0.2 never
 * becomes 0.30000000000000004. Null for anything else, also for more decimals than the currency.
 */
export function parseMoney(text: string, digits: number): number | null {
  const value = text.trim();
  if (!MONEY.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > digits) return null;
  const minor = Number(`${whole}${fraction.padEnd(digits, '0')}`);
  return Number.isSafeInteger(minor) && minor <= MAX_AMOUNT ? minor : null;
}

const YES = new Set(['yes', 'y', 'true', '1']);
const NO = new Set(['no', 'n', 'false', '0']);

/** Text of a cell turned into what a custom field expects; the field's own rules check it. */
function customValue(field: CustomFieldDefinition, text: string): unknown {
  switch (field.type) {
    case 'number':
      return /^-?\d+$/.test(text) ? Number(text) : text;
    case 'boolean': {
      const lower = text.toLowerCase();
      return YES.has(lower) ? true : NO.has(lower) ? false : text;
    }
    case 'date':
      // A date typed into Excel arrives as a day number.
      if (/^\d{1,6}$/.test(text)) {
        const date = new Date(Date.UTC(1899, 11, 30) + Number(text) * 86_400_000);
        return date.toISOString().slice(0, 10);
      }
      return text;
    case 'select': {
      const option = field.options.find(
        (o) => o.key === text || nameKey(o.label) === nameKey(text),
      );
      return option?.key ?? text;
    }
    case 'multi_select':
      return text
        .split(/[;,]/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map(
          (part) =>
            field.options.find((o) => o.key === part || nameKey(o.label) === nameKey(part))?.key ??
            part,
        );
    default:
      return text;
  }
}

const categoryPath = (category: Category, all: readonly Category[]) =>
  [...category.ancestorIds.map((id) => all.find((c) => c.id === id)?.name ?? ''), category.name]
    .map(nameKey)
    .join('>');

/**
 * Checks one row against the catalog rules and builds the product it creates. Duplicates against
 * the file and the database are checked by the caller, which sees all rows. Reference names must
 * match exactly (ignoring case and spaces); nothing is created for a name that does not.
 */
export function checkRow(
  values: RowValues,
  refs: ImportReferences,
): { product: RowProduct | null; errors: RowError[] } {
  const errors: RowError[] = [];
  const add = (column: string, code: string, message: string) =>
    errors.push({ column, code, message });
  const get = (key: ImportColumnKey) => (values[key] ?? '').trim();

  const sku = get('sku');
  if (!sku) add('sku', 'REQUIRED', 'SKU is required');
  else if (!SKU_PATTERN.test(sku))
    add('sku', 'SKU_INVALID', 'Use 1 to 40 letters, digits, ".", "_", "-" or "/"');
  const name = get('name').replace(/\s+/g, ' ');
  if (!name) add('name', 'REQUIRED', 'Product Name is required');
  const texts: [ImportColumnKey, number][] = [
    ['name', PRODUCT_TEXT.name],
    ['genericName', PRODUCT_TEXT.genericName],
    ['manufacturer', PRODUCT_TEXT.manufacturer],
    ['strength', PRODUCT_TEXT.strength],
    ['description', PRODUCT_TEXT.description],
  ];
  for (const [key, max] of texts) {
    if (get(key).length > max) add(key, 'TOO_LONG', `At most ${max} characters`);
  }

  const find = <T extends { status: string }>(
    column: ImportColumnKey,
    label: string,
    matches: T[],
  ) => {
    if (matches.length === 0) {
      add(
        column,
        'NOT_FOUND',
        `No ${label} "${get(column)}" exists. Create it first or fix the spelling`,
      );
      return null;
    }
    if (matches.length > 1) {
      add(column, 'AMBIGUOUS', `"${get(column)}" matches several ${label}s; use the full path`);
      return null;
    }
    if (matches[0]!.status !== 'active') {
      add(column, 'INACTIVE', `The ${label} "${get(column)}" is inactive`);
      return null;
    }
    return matches[0]!;
  };

  let brandId: string | null = null;
  if (get('brand')) {
    const key = nameKey(get('brand'));
    brandId =
      find(
        'brand',
        'brand',
        refs.brands.filter((b) => nameKey(b.name) === key),
      )?.id ?? null;
  }
  let categoryId: string | null = null;
  if (get('category')) {
    const text = get('category');
    const path = text
      .split(/\s*[>/]\s*/)
      .map(nameKey)
      .join('>');
    const matches = text.match(/[>/]/)
      ? refs.categories.filter((c) => categoryPath(c, refs.categories) === path)
      : refs.categories.filter((c) => nameKey(c.name) === nameKey(text));
    categoryId = find('category', 'category', matches)?.id ?? null;
  }
  const unitOf = (column: ImportColumnKey) => {
    const text = get(column);
    const matches = refs.units.filter((u) => u.code === text.toUpperCase());
    return find(
      column,
      'unit',
      matches.length ? matches : refs.units.filter((u) => nameKey(u.name) === nameKey(text)),
    );
  };
  let baseUnitId: string | null = null;
  if (!get('baseUnit')) add('baseUnit', 'REQUIRED', 'Base Unit is required');
  else baseUnitId = unitOf('baseUnit')?.id ?? null;

  let taxClassId: string | null = null;
  if (get('taxClass')) {
    const text = get('taxClass');
    const byCode = refs.taxClasses.filter((t) => t.code.toUpperCase() === text.toUpperCase());
    taxClassId =
      find(
        'taxClass',
        'tax class',
        byCode.length ? byCode : refs.taxClasses.filter((t) => nameKey(t.name) === nameKey(text)),
      )?.id ?? null;
  }

  let dosageForm: DosageForm | null = null;
  if (get('dosageForm')) {
    const text = get('dosageForm').toLowerCase().replace(/\s+/g, '_');
    if ((DOSAGE_FORMS as readonly string[]).includes(text)) dosageForm = text as DosageForm;
    else add('dosageForm', 'INVALID', `Use one of: ${DOSAGE_FORMS.join(', ')}`);
  }

  const choice = (column: ImportColumnKey, fallback: boolean) => {
    const text = get(column).toLowerCase();
    if (!text) return fallback;
    if (YES.has(text)) return true;
    if (NO.has(text)) return false;
    add(column, 'INVALID', 'Use yes or no');
    return fallback;
  };
  const tracksBatches = choice('tracksBatches', true);
  const statusText = get('status').toLowerCase() || 'active';
  if (statusText !== 'active' && statusText !== 'draft')
    add('status', 'INVALID', 'Use active or draft');
  const status = statusText === 'draft' ? 'draft' : 'active';

  const money = (column: ImportColumnKey): number | null | undefined => {
    const text = get(column);
    if (!text) return undefined;
    const column_ = IMPORT_COLUMNS.find((c) => c.key === column)!;
    if (column_.cost && !refs.mayEditCosts) {
      add(column, 'COSTS_FORBIDDEN', 'Purchase prices need the permission to see costs');
      return undefined;
    }
    if (!refs.currency) {
      add(column, 'CURRENCY_REQUIRED', 'Choose the company currency in the settings first');
      return undefined;
    }
    const value = parseMoney(text, refs.digits);
    if (value === null) {
      add(
        column,
        'PRICE_INVALID',
        `Enter an amount like 12.50, at most ${refs.digits} decimals, without currency or thousands separators`,
      );
    }
    return value;
  };
  const sellingPrice = money('sellingPrice');
  const purchasePrice = money('purchasePrice');
  const packSellingPrice = money('packSellingPrice');
  const packPurchasePrice = money('packPurchasePrice');

  const barcodeOf = (column: ImportColumnKey) => {
    const code = normalizeBarcode(get(column) || null);
    if (code !== null && !BARCODE_PATTERN.test(code)) {
      add(column, 'BARCODE_INVALID', 'Use capitals, digits, "." and "-" only, up to 64 characters');
    }
    return code;
  };
  const barcode = barcodeOf('barcode');
  const packBarcode = barcodeOf('packBarcode');

  const packaging: PackagingInput[] = [];
  if (baseUnitId) {
    packaging.push({
      unitId: baseUnitId,
      factor: 1,
      sellable: true,
      purchasable: purchasePrice !== undefined && purchasePrice !== null,
      price: sellingPrice ?? null,
      ...(refs.mayEditCosts && { cost: purchasePrice ?? null }),
      barcode,
      status: 'active',
    });
  }
  const packGiven = [
    'packUnit',
    'packFactor',
    'packBarcode',
    'packSellingPrice',
    'packPurchasePrice',
  ].some((k) => get(k as ImportColumnKey) !== '');
  if (packGiven) {
    const unit = get('packUnit') ? unitOf('packUnit') : null;
    if (!get('packUnit'))
      add('packUnit', 'REQUIRED', 'Pack Unit is required when pack columns are filled');
    const factor = Number(get('packFactor'));
    if (!/^\d+$/.test(get('packFactor')) || factor < 2 || factor > MAX_FACTOR) {
      add('packFactor', 'INVALID', `Enter a whole number from 2 to ${MAX_FACTOR}`);
    }
    if (unit && unit.id === baseUnitId)
      add('packUnit', 'DUPLICATE', 'The pack unit must differ from the base unit');
    if (unit) {
      packaging.push({
        unitId: unit.id,
        factor,
        sellable: packSellingPrice !== undefined && packSellingPrice !== null,
        purchasable: true,
        price: packSellingPrice ?? null,
        ...(refs.mayEditCosts && { cost: packPurchasePrice ?? null }),
        barcode: packBarcode,
        status: 'active',
      });
    }
  }
  if (barcode && packBarcode && barcode === packBarcode) {
    add('packBarcode', 'DUPLICATE_BARCODE', 'The pack barcode equals the base barcode');
  }

  const customFields: Record<string, unknown> = {};
  for (const field of refs.fields.filter((f) => f.status === 'active')) {
    const text = (values[`cf:${field.key}`] ?? '').trim();
    if (text) customFields[field.key] = customValue(field, text);
  }

  if (errors.length > 0) return { product: null, errors };

  // The catalog's own rules, as ProductService applies them on save.
  try {
    mergePackaging(packaging, {
      stored: [],
      storedBaseUnitId: null,
      baseUnitId,
      mayEditCosts: refs.mayEditCosts,
      newId: () => 'new',
    });
  } catch (error) {
    add(
      'baseUnit',
      (error as { code?: string }).code ?? 'PACKAGING_INVALID',
      'The packaging is invalid',
    );
  }
  if (status === 'active') {
    for (const issue of activationIssues({
      name,
      sku,
      genericName: get('genericName'),
      brandId,
      categoryId,
      manufacturer: get('manufacturer'),
      dosageForm,
      strength: get('strength'),
      description: get('description'),
      baseUnitId,
      taxClassId,
      tracksBatches,
      packaging: packaging.map((p, i) => ({ ...p, id: String(i), cost: null, locked: false })),
    })) {
      if (issue.field === 'categoryId')
        add(
          'category',
          'REQUIRED_FOR_ACTIVE',
          'An active product needs a category (or set Status to draft)',
        );
      else if (issue.field.endsWith('.price') || issue.code === 'SELLABLE_REQUIRED') {
        add(
          issue.field.startsWith('packaging[1]') ? 'packSellingPrice' : 'sellingPrice',
          'REQUIRED_FOR_ACTIVE',
          'An active product needs a selling price (or set Status to draft)',
        );
      } else add('baseUnit', issue.code, 'The product is not complete enough to be active');
    }
  }
  if (errors.length > 0) return { product: null, errors };

  const hasAmounts = packaging.some((p) => p.price !== null || (p.cost ?? null) !== null);
  return {
    errors,
    product: {
      sku,
      status,
      barcodes: [barcode, packBarcode].filter((b): b is string => b !== null),
      input: {
        name,
        sku,
        genericName: get('genericName'),
        brandId,
        categoryId,
        manufacturer: get('manufacturer'),
        dosageForm,
        strength: get('strength'),
        description: get('description'),
        baseUnitId,
        taxClassId,
        tracksBatches,
        packaging,
        currency: hasAmounts ? refs.currency : null,
        customFields,
      },
    },
  };
}

export type ImportStatus = 'validated' | 'importing' | 'completed' | 'failed';
export type ImportRowStatus = 'valid' | 'invalid' | 'imported' | 'failed';

export interface ImportTotals {
  readonly rows: number;
  readonly valid: number;
  readonly invalid: number;
  readonly imported: number;
  readonly failed: number;
}

/** Counts of rows per kind of problem, for the preview. */
export type IssueCounts = Readonly<Record<string, number>>;

export interface ProductImport {
  readonly id: string;
  readonly fileName: string;
  readonly fileType: 'xlsx' | 'csv';
  readonly status: ImportStatus;
  readonly totals: ImportTotals;
  readonly issues: IssueCounts;
  readonly columns: readonly string[];
  readonly ignoredColumns: readonly string[];
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly confirmedBy: string | null;
  readonly confirmedAt: Date | null;
  readonly completedAt: Date | null;
  /** Why an import stopped, when it did. */
  readonly failure: string | null;
  readonly leaseUntil: Date | null;
}

export interface ImportRow {
  readonly id: string;
  readonly rowNumber: number;
  readonly status: ImportRowStatus;
  readonly values: RowValues;
  readonly errors: readonly RowError[];
  readonly productId: string | null;
}

export abstract class ProductImportRepository {
  abstract create(
    scope: TenantScope,
    input: Omit<
      ProductImport,
      'id' | 'createdAt' | 'confirmedBy' | 'confirmedAt' | 'completedAt' | 'failure' | 'leaseUntil'
    >,
  ): Promise<ProductImport>;
  abstract findById(scope: TenantScope, id: string): Promise<ProductImport | null>;
  abstract page(scope: TenantScope, query: PageQuery<'createdAt'>): Promise<Page<ProductImport>>;
  /**
   * Starts or resumes the import: only from `validated`, or from `importing` or `failed` whose
   * lease has run out. Null when another request holds it.
   */
  abstract acquire(
    scope: TenantScope,
    id: string,
    actorId: string,
    leaseUntil: Date,
    now: Date,
  ): Promise<ProductImport | null>;
  abstract renew(scope: TenantScope, id: string, leaseUntil: Date): Promise<void>;
  abstract finish(
    scope: TenantScope,
    id: string,
    status: 'completed' | 'failed',
    totals: ImportTotals,
    failure: string | null,
  ): Promise<ProductImport | null>;
}

export abstract class ProductImportRowRepository {
  abstract insertMany(
    scope: TenantScope,
    importId: string,
    rows: readonly Omit<ImportRow, 'id'>[],
  ): Promise<void>;
  abstract page(
    scope: TenantScope,
    importId: string,
    query: PageQuery<'rowNumber'>,
    statuses?: readonly ImportRowStatus[],
  ): Promise<Page<ImportRow>>;
  /** Rows still waiting to be created, in row order. */
  abstract pending(scope: TenantScope, importId: string, limit: number): Promise<ImportRow[]>;
  abstract markImported(scope: TenantScope, rowId: string, productId: string): Promise<void>;
  abstract markFailed(
    scope: TenantScope,
    rowId: string,
    errors: readonly RowError[],
  ): Promise<void>;
  abstract count(scope: TenantScope, importId: string): Promise<Record<ImportRowStatus, number>>;
}
