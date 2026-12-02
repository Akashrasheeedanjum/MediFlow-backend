import { forbidden } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { CustomFieldValues } from '../../custom-fields/domain/values';
import { cleanName, invalid, nameKey, type ActiveStatus } from './common';
import { MAX_FACTOR } from './quantity';

export type ProductStatus = 'draft' | 'active' | 'inactive';

/** A product attribute, not a unit: syrup is counted in bottles, cream in tubes. */
export const DOSAGE_FORMS = [
  'tablet',
  'capsule',
  'syrup',
  'suspension',
  'solution',
  'injection',
  'infusion',
  'cream',
  'ointment',
  'gel',
  'lotion',
  'drops',
  'inhaler',
  'spray',
  'powder',
  'granules',
  'suppository',
  'patch',
  'lozenge',
  'other',
] as const;
export type DosageForm = (typeof DOSAGE_FORMS)[number];

export const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/;
export const BARCODE_PATTERN = /^[A-Z0-9][A-Z0-9.-]{0,63}$/;
export const MAX_PACKAGING_LEVELS = 10;
/** Largest amount in minor units. Well inside the safe integers. */
export const MAX_AMOUNT = 1_000_000_000_000;
export const PRODUCT_TEXT = {
  name: 150,
  genericName: 150,
  manufacturer: 150,
  strength: 50,
  description: 2000,
} as const;
export const BULK_LIMIT = 100;

/**
 * One way the product is counted or packed. The level with factor 1 is the base unit; the others
 * contain `factor` base units. Quantities are always whole base units.
 */
export interface PackagingLevel {
  readonly id: string;
  readonly unitId: string;
  readonly factor: number;
  readonly sellable: boolean;
  readonly purchasable: boolean;
  /** Selling price of one level, in minor units of the company currency. */
  readonly price: number | null;
  /** Reference purchase cost of one level. Readable with `catalog.costs.read` only. */
  readonly cost: number | null;
  /** Unique in the company. */
  readonly barcode: string | null;
  readonly status: ActiveStatus;
  /** Used by a document or a stock movement: unit and factor can never change again. */
  readonly locked: boolean;
}

export interface ProductDetails {
  readonly name: string;
  /** Unique in the company, ignoring case. */
  readonly sku: string;
  /** Products with the same generic name are variants of each other. */
  readonly genericName: string;
  readonly brandId: string | null;
  readonly categoryId: string | null;
  readonly manufacturer: string;
  readonly dosageForm: DosageForm | null;
  /** Free text, for example "500 mg" or "250 mg/5 ml". */
  readonly strength: string;
  readonly description: string;
  readonly baseUnitId: string | null;
  /** Null: the company's default tax class applies. */
  readonly taxClassId: string | null;
  /** Stock is kept per batch with an expiry date. Fixed once stock exists (rule R2). */
  readonly tracksBatches: boolean;
  readonly packaging: readonly PackagingLevel[];
}

export interface Product extends ProductDetails {
  readonly id: string;
  readonly status: ProductStatus;
  /** Increases with every change. Edits must name the version they started from. */
  readonly version: number;
  /** Stock movements or balances exist. Set by the inventory, never by an edit. */
  readonly stockStarted: boolean;
  /** The currency of all amounts, set when the first amount is saved. */
  readonly currency: string | null;
  readonly customFields: CustomFieldValues;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface PackagingInput {
  /** Missing for a new level. */
  readonly id?: string;
  readonly unitId: string;
  readonly factor: number;
  readonly sellable: boolean;
  readonly purchasable: boolean;
  readonly price: number | null;
  /** Undefined keeps the stored cost. */
  readonly cost?: number | null;
  readonly barcode: string | null;
  readonly status: ActiveStatus;
}

export interface Issue {
  readonly field: string;
  readonly code: string;
}

/** Cleans and checks the SKU. Returns it with its comparison key. */
export function normalizeSku(sku: string): { sku: string; skuKey: string } {
  const value = sku.trim();
  if (!SKU_PATTERN.test(value)) {
    throw invalid('SKU_INVALID', 'Use 1 to 40 letters, digits, ".", "_", "-" or "/"');
  }
  return { sku: value, skuKey: value.toUpperCase() };
}

/** Barcodes are compared in capitals, without surrounding spaces. Empty means none. */
export function normalizeBarcode(code: string | null): string | null {
  if (code === null) return null;
  const value = code.trim().toUpperCase();
  return value === '' ? null : value;
}

const isAmount = (value: number | null | undefined) =>
  value === null ||
  value === undefined ||
  (Number.isSafeInteger(value) && value >= 0 && value <= MAX_AMOUNT);

export interface PackagingContext {
  readonly stored: readonly PackagingLevel[];
  readonly storedBaseUnitId: string | null;
  readonly baseUnitId: string | null;
  /** Without `catalog.costs.read`, costs cannot be sent and stored ones are kept. */
  readonly mayEditCosts: boolean;
  readonly newId: () => string;
}

/**
 * The packaging levels to store. Levels used by documents stay, with their unit and factor; unused
 * levels can be removed. Throws PACKAGING_INVALID with one issue per problem, PACKAGING_LOCKED or
 * COSTS_FORBIDDEN.
 */
export function mergePackaging(
  input: readonly PackagingInput[],
  context: PackagingContext,
): PackagingLevel[] {
  const { stored, mayEditCosts, baseUnitId } = context;
  const byId = new Map(stored.map((level) => [level.id, level]));
  const locked = stored.filter(({ locked }) => locked);

  if (locked.length > 0 && baseUnitId !== context.storedBaseUnitId) {
    throw lockedError('The base unit is used by documents and cannot change');
  }
  if (!mayEditCosts && input.some(({ cost }) => cost !== undefined)) {
    throw forbidden('COSTS_FORBIDDEN', 'Costs need the permission catalog.costs.read');
  }
  const issues: Issue[] = [];
  const at = (index: number, field: string, code: string) =>
    issues.push({ field: `packaging[${index}].${field}`, code });

  if (input.length > MAX_PACKAGING_LEVELS) issues.push({ field: 'packaging', code: 'TOO_MANY' });
  const seenIds = new Set<string>();
  const levels = input.map((level, index): PackagingLevel => {
    const before = level.id === undefined ? undefined : byId.get(level.id);
    if (level.id !== undefined) {
      if (!before || seenIds.has(level.id)) at(index, 'id', 'UNKNOWN');
      seenIds.add(level.id);
    }
    if (before?.locked && (before.unitId !== level.unitId || before.factor !== level.factor)) {
      throw lockedError('A packaging level used by documents keeps its unit and factor');
    }
    if (!Number.isInteger(level.factor) || level.factor < 1 || level.factor > MAX_FACTOR) {
      at(index, 'factor', 'INVALID');
    }
    if (!isAmount(level.price)) at(index, 'price', 'INVALID');
    if (!isAmount(level.cost)) at(index, 'cost', 'INVALID');
    const barcode = normalizeBarcode(level.barcode);
    if (barcode !== null && !BARCODE_PATTERN.test(barcode)) at(index, 'barcode', 'INVALID');
    const cost = mayEditCosts && level.cost !== undefined ? level.cost : (before?.cost ?? null);
    return {
      id: before?.id ?? context.newId(),
      unitId: level.unitId,
      factor: level.factor,
      sellable: level.sellable,
      purchasable: level.purchasable,
      price: level.sellable ? level.price : null,
      cost: level.purchasable ? cost : null,
      barcode,
      status: level.status,
      locked: before?.locked ?? false,
    };
  });

  for (const level of locked) {
    if (!seenIds.has(level.id)) {
      throw lockedError('A packaging level used by documents can be deactivated, not removed');
    }
  }
  if (levels.length > 0) {
    if (baseUnitId === null) issues.push({ field: 'baseUnitId', code: 'REQUIRED' });
    const base = levels.filter(({ factor }) => factor === 1);
    if (base.length !== 1) issues.push({ field: 'packaging', code: 'ONE_BASE_LEVEL' });
    else if (base[0]!.unitId !== baseUnitId || base[0]!.status !== 'active') {
      issues.push({ field: 'packaging', code: 'BASE_LEVEL_MISMATCH' });
    }
    levels.forEach(({ unitId, barcode }, index) => {
      if (levels.findIndex((other) => other.unitId === unitId) !== index)
        at(index, 'unitId', 'DUPLICATE');
      if (barcode && levels.findIndex((other) => other.barcode === barcode) !== index) {
        at(index, 'barcode', 'DUPLICATE');
      }
    });
  }
  if (issues.length > 0) {
    throw invalid('PACKAGING_INVALID', 'The packaging levels are invalid', issues);
  }
  return levels;
}

const lockedError = (message: string) => invalid('PACKAGING_LOCKED', message);

/** Whether any price or cost is stored, which needs (and locks) the company currency. */
export const hasAmounts = (levels: readonly PackagingLevel[]): boolean =>
  levels.some(({ price, cost }) => price !== null || cost !== null);

/** What an active product needs. Empty when it can be activated. */
export function activationIssues(product: ProductDetails): Issue[] {
  const issues: Issue[] = [];
  if (!product.categoryId) issues.push({ field: 'categoryId', code: 'REQUIRED' });
  if (!product.baseUnitId) issues.push({ field: 'baseUnitId', code: 'REQUIRED' });
  const active = product.packaging.filter(({ status }) => status === 'active');
  if (!active.some(({ factor }) => factor === 1)) {
    issues.push({ field: 'packaging', code: 'BASE_LEVEL_REQUIRED' });
  }
  if (!active.some(({ sellable }) => sellable)) {
    issues.push({ field: 'packaging', code: 'SELLABLE_REQUIRED' });
  }
  product.packaging.forEach(({ status, sellable, price }, index) => {
    if (status === 'active' && sellable && price === null) {
      issues.push({ field: `packaging[${index}].price`, code: 'REQUIRED' });
    }
  });
  return issues;
}

/** Allowed status changes. A product never goes back to draft. */
export const STATUS_CHANGES: Readonly<Record<ProductStatus, readonly ProductStatus[]>> = {
  draft: ['active', 'inactive'],
  active: ['inactive'],
  inactive: ['active'],
};

/** Units that an active product depends on. */
export const unitsOf = (product: Pick<ProductDetails, 'baseUnitId' | 'packaging'>): string[] => [
  ...new Set([
    ...(product.baseUnitId ? [product.baseUnitId] : []),
    ...product.packaging.filter(({ status }) => status === 'active').map(({ unitId }) => unitId),
  ]),
];

/** Names of the fields that differ, for the audit log. Values are never logged. */
export function changedFields(before: ProductDetails, after: ProductDetails): string[] {
  const keys: (keyof ProductDetails)[] = [
    'name',
    'sku',
    'genericName',
    'brandId',
    'categoryId',
    'manufacturer',
    'dosageForm',
    'strength',
    'description',
    'baseUnitId',
    'taxClassId',
    'tracksBatches',
    'packaging',
  ];
  return keys.filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

export const textFields = (details: {
  name: string;
  genericName: string;
  manufacturer: string;
  strength: string;
  description: string;
}) => ({
  name: cleanName(details.name),
  genericName: cleanName(details.genericName),
  manufacturer: cleanName(details.manufacturer),
  strength: cleanName(details.strength),
  description: details.description.trim(),
});

export const genericKeyOf = (genericName: string) => nameKey(genericName);

export interface ProductWrite extends ProductDetails {
  readonly currency: string | null;
  readonly customFields: CustomFieldValues;
}

export interface ProductFilter {
  /** Part of the name, generic name or SKU. */
  q?: string;
  status?: ProductStatus;
  /** Any of these categories. */
  categoryIds?: readonly string[];
  brandId?: string;
  dosageForm?: DosageForm;
  /** Exactly this generic name, ignoring case: the variants of a medicine. */
  genericName?: string;
}

export type ProductSort = 'name' | 'sku' | 'createdAt' | 'updatedAt';

export type ProductReference = { unitId: string } | { categoryId: string } | { brandId: string };

export abstract class ProductRepository {
  abstract page(
    scope: TenantScope,
    query: PageQuery<ProductSort>,
    filter: ProductFilter,
  ): Promise<Page<Product>>;
  abstract findById(scope: TenantScope, id: string): Promise<Product | null>;
  abstract findByIds(scope: TenantScope, ids: readonly string[]): Promise<Product[]>;
  abstract findBySku(scope: TenantScope, sku: string): Promise<Product | null>;
  /** Which of these SKUs (in capitals) exist in the company. */
  abstract existingSkuKeys(scope: TenantScope, skuKeys: readonly string[]): Promise<string[]>;
  /** Throws SKU_TAKEN. */
  abstract create(
    scope: TenantScope,
    input: ProductWrite & { status: ProductStatus },
  ): Promise<Product>;
  /** Null when the product is missing or its version is not `expectedVersion`. Throws SKU_TAKEN. */
  abstract update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    input: ProductWrite,
  ): Promise<Product | null>;
  /** Null when the product is missing or its version is not `expectedVersion`. */
  abstract setStatus(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    status: ProductStatus,
  ): Promise<Product | null>;
  /**
   * Marks levels as used by a stock movement or document (rule R5) and the product as having
   * stock (rule R2). Always writes the product, so a concurrent edit conflicts with it.
   */
  abstract recordStockUse(
    scope: TenantScope,
    id: string,
    packagingIds: readonly string[],
  ): Promise<Product | null>;
  abstract countActive(scope: TenantScope, reference: ProductReference): Promise<number>;
}

/** The barcode registry: one record per barcode, unique in the company, never deleted. */
export abstract class ProductCodeRepository {
  /**
   * Registers the product's current barcodes. Codes it no longer uses stay reserved to it, so a
   * barcode never moves to another product. Throws BARCODE_TAKEN, with the codes in `details`,
   * when another product holds one of them.
   */
  abstract register(
    scope: TenantScope,
    productId: string,
    codes: readonly { code: string; packagingId: string }[],
  ): Promise<void>;
  abstract find(
    scope: TenantScope,
    code: string,
  ): Promise<{ productId: string; packagingId: string } | null>;
  /** Which of these barcodes are registered in the company, also those no longer in use. */
  abstract existingCodes(scope: TenantScope, codes: readonly string[]): Promise<string[]>;
}
