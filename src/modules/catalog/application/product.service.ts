import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { conflict, DomainError, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { holdsAnywhere, type TenantAccess } from '../../../core/tenancy/tenant-access';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { CustomFieldValuesService } from '../../custom-fields/application/custom-field-values.service';
import { CurrencyLockService } from '../../settings/application/currency-lock.service';
import { TaxClassService } from '../../settings/application/tax-class.service';
import { BrandRepository } from '../domain/brand';
import { CategoryRepository } from '../domain/category';
import { invalid } from '../domain/common';
import {
  activationIssues,
  BULK_LIMIT,
  changedFields,
  hasAmounts,
  mergePackaging,
  normalizeBarcode,
  normalizeSku,
  ProductCodeRepository,
  ProductRepository,
  STATUS_CHANGES,
  textFields,
  unitsOf,
  type DosageForm,
  type Issue,
  type PackagingInput,
  type Product,
  type ProductDetails,
  type ProductFilter,
  type ProductSort,
  type ProductStatus,
  type ProductWrite,
} from '../domain/product';
import { UnitRepository } from '../domain/unit';
import { CategoryService } from './category.service';

export interface ProductInput {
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
  /** Missing: unchanged, or true for a new product. */
  readonly tracksBatches?: boolean;
  readonly packaging: readonly PackagingInput[];
  /** The currency the amounts were entered in. Needed when any price or cost is set. */
  readonly currency: string | null;
  readonly customFields?: unknown;
}

export interface ProductListFilter extends Omit<ProductFilter, 'categoryIds'> {
  categoryId?: string;
}

export interface LookupResult {
  readonly product: Product;
  /** The packaging level of a barcode. Null when found by SKU. */
  readonly packagingId: string | null;
  readonly matchedBy: 'barcode' | 'sku';
}

const versionConflict = () =>
  conflict('VERSION_CONFLICT', 'The product was changed meanwhile. Reload it and try again');

const incomplete = (issues: Issue[]) =>
  invalid('PRODUCT_INCOMPLETE', 'The product is not complete enough to be active', issues);

/** Whether the actor may see and enter costs. Checked on every response, not only in the UI. */
export const maySeeCosts = (access: TenantAccess): boolean =>
  access.isOwner || holdsAnywhere(access, PERMISSION.catalogCostsRead);

@Injectable()
export class ProductService {
  constructor(
    private readonly products: ProductRepository,
    private readonly codes: ProductCodeRepository,
    private readonly units: UnitRepository,
    private readonly brands: BrandRepository,
    private readonly categories: CategoryRepository,
    private readonly categoryService: CategoryService,
    private readonly taxClasses: TaxClassService,
    private readonly currency: CurrencyLockService,
    private readonly customFields: CustomFieldValuesService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  async page(
    scope: TenantScope,
    query: PageQuery<ProductSort>,
    { categoryId, ...filter }: ProductListFilter,
  ): Promise<Page<Product>> {
    const categoryIds = categoryId
      ? await this.categoryService.withDescendants(scope, categoryId)
      : undefined;
    return this.products.page(scope, query, { ...filter, categoryIds });
  }

  /** Products by id, for documents and stock views. Unknown ids are left out. */
  getMany(scope: TenantScope, ids: readonly string[]): Promise<Product[]> {
    return ids.length === 0 ? Promise.resolve([]) : this.products.findByIds(scope, ids);
  }

  async get(scope: TenantScope, id: string): Promise<Product> {
    const product = await this.products.findById(scope, id);
    if (!product) throw notFound('Product');
    return product;
  }

  /** A scanned barcode first, then an SKU. Barcodes the product no longer uses find nothing. */
  async lookup(scope: TenantScope, code: string): Promise<LookupResult> {
    const barcode = normalizeBarcode(code);
    const registered = barcode ? await this.codes.find(scope, barcode) : null;
    if (registered) {
      const product = await this.products.findById(scope, registered.productId);
      const level = product?.packaging.find((p) => p.barcode === barcode);
      if (product && level) return { product, packagingId: level.id, matchedBy: 'barcode' };
    }
    const bySku = await this.products.findBySku(scope, code);
    if (bySku) return { product: bySku, packagingId: null, matchedBy: 'sku' };
    throw notFound('Product');
  }

  /**
   * `within` runs in the same transaction after the product is saved, so a caller's own record
   * (an import row) commits or rolls back together with the product.
   */
  create(
    actor: TenantActor,
    input: ProductInput,
    status: 'draft' | 'active',
    within?: (product: Product) => Promise<void>,
  ): Promise<Product> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const write = await this.prepare(actor, input, null);
      if (status === 'active') await this.assertActivatable(scope, write);
      const product = await this.products.create(scope, { ...write, status });
      await this.registerBarcodes(scope, product);
      await this.record(actor, 'product.created', product, { status });
      if (within) await within(product);
      return product;
    });
  }

  /** `expectedVersion` is the version the edit started from. A newer one fails. */
  update(
    actor: TenantActor,
    id: string,
    expectedVersion: number,
    input: ProductInput,
  ): Promise<Product> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const stored = await this.get(scope, id);
      if (stored.version !== expectedVersion) throw versionConflict();
      const write = await this.prepare(actor, input, stored);
      if (stored.status === 'active') await this.assertActivatable(scope, write);
      const product = await this.products.update(scope, id, expectedVersion, write);
      if (!product) throw versionConflict();
      await this.registerBarcodes(scope, product);
      const changed = changedFields(stored, product);
      if (JSON.stringify(stored.customFields) !== JSON.stringify(product.customFields)) {
        changed.push('customFields');
      }
      await this.record(actor, 'product.updated', product, { changed });
      return product;
    });
  }

  /** Without `expectedVersion` the current version is used, as in bulk changes. */
  setStatus(
    actor: TenantActor,
    id: string,
    status: ProductStatus,
    expectedVersion?: number,
  ): Promise<Product> {
    return this.transactions.run(async () => {
      const stored = await this.get(actor.tenant.scope, id);
      return this.changeStatus(actor, stored, status, expectedVersion);
    });
  }

  /** All or nothing. Products already in the status are left as they are. */
  setStatusMany(
    actor: TenantActor,
    ids: readonly string[],
    status: ProductStatus,
  ): Promise<Product[]> {
    if (ids.length === 0 || ids.length > BULK_LIMIT || new Set(ids).size !== ids.length) {
      throw invalid('BULK_INVALID', `Send 1 to ${BULK_LIMIT} different products`);
    }
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const found = await this.products.findByIds(scope, ids);
      if (found.length !== ids.length) throw notFound('Product');
      const results: Product[] = [];
      const problems: { id: string; code: string; issues?: Issue[] }[] = [];
      for (const product of found) {
        if (product.status === status) {
          results.push(product);
          continue;
        }
        try {
          results.push(await this.changeStatus(actor, product, status, undefined, true));
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
          const issues = Array.isArray(error.details) ? (error.details as Issue[]) : undefined;
          problems.push({ id: product.id, code: error.code, ...(issues && { issues }) });
        }
      }
      if (problems.length > 0) {
        throw invalid('BULK_STATUS_REFUSED', 'Some products cannot change status', problems);
      }
      return results;
    });
  }

  /**
   * For the inventory, inside the transaction that records stock: the levels are used (R5) and
   * the product has stock (R2). Newly locked levels are audited once.
   */
  async recordStockUse(
    actor: TenantActor,
    productId: string,
    packagingIds: readonly string[],
  ): Promise<Product> {
    const scope = actor.tenant.scope;
    const stored = await this.get(scope, productId);
    const unknown = packagingIds.filter((id) => !stored.packaging.some((level) => level.id === id));
    if (unknown.length > 0) throw notFound('Packaging level');
    const product = await this.products.recordStockUse(scope, productId, packagingIds);
    if (!product) throw notFound('Product');
    const newly = packagingIds.filter(
      (id) => !stored.packaging.find((level) => level.id === id)?.locked,
    );
    if (newly.length > 0) {
      const entry = auditEntry(actor, 'product.packaging-locked', 'product', productId, {
        packagingIds: newly,
      });
      await this.audit.recordTenant(scope, entry);
    }
    return product;
  }

  private async changeStatus(
    actor: TenantActor,
    stored: Product,
    status: ProductStatus,
    expectedVersion: number | undefined,
    bulk = false,
  ): Promise<Product> {
    const scope = actor.tenant.scope;
    if (!STATUS_CHANGES[stored.status].includes(status)) {
      throw invalid(
        'INVALID_STATUS_TRANSITION',
        `A ${stored.status} product cannot become ${status}`,
      );
    }
    const version = expectedVersion ?? stored.version;
    if (stored.version !== version) throw versionConflict();
    if (status === 'active') await this.assertActivatable(scope, stored);
    const product = await this.products.setStatus(scope, stored.id, version, status);
    if (!product) throw versionConflict();
    await this.record(actor, `product.${status}`, product, bulk ? { bulk } : {});
    return product;
  }

  /** Cleans and checks the input, merged with the stored product. Locks the currency if needed. */
  private async prepare(
    actor: TenantActor,
    input: ProductInput,
    stored: Product | null,
  ): Promise<ProductWrite> {
    const scope = actor.tenant.scope;
    const { sku } = normalizeSku(input.sku);
    const packaging = mergePackaging(input.packaging, {
      stored: stored?.packaging ?? [],
      storedBaseUnitId: stored?.baseUnitId ?? null,
      baseUnitId: input.baseUnitId,
      mayEditCosts: maySeeCosts(actor.tenant),
      // 12 random bytes: the shape of a database id, without depending on the database.
      newId: () => randomBytes(12).toString('hex'),
    });
    const details: ProductDetails = {
      ...textFields(input),
      sku,
      brandId: input.brandId,
      categoryId: input.categoryId,
      dosageForm: input.dosageForm,
      baseUnitId: input.baseUnitId,
      taxClassId: input.taxClassId,
      tracksBatches: input.tracksBatches ?? stored?.tracksBatches ?? true,
      packaging,
    };
    // Rule R2. The inventory writes the product with its first stock, so this cannot race.
    if (stored?.stockStarted && details.tracksBatches !== stored.tracksBatches) {
      throw conflict('TRACKING_LOCKED', 'Batch tracking cannot change once the product has stock');
    }
    if (!details.name) throw invalid('PRODUCT_NAME_REQUIRED', 'A product needs a name');
    await this.assertNewReferencesActive(scope, details, stored);
    let currency = stored?.currency ?? null;
    if (hasAmounts(packaging)) currency = (await this.currency.lockFor(actor, input.currency)).code;
    const customFields = await this.customFields.prepare(
      scope,
      'product',
      input.customFields,
      stored?.customFields ?? null,
    );
    return { ...details, currency, customFields };
  }

  /**
   * References that this save adds must exist and be active. References kept from before may have
   * been deactivated meanwhile; an active product can never keep them (see assertActivatable).
   */
  private async assertNewReferencesActive(
    scope: TenantScope,
    next: ProductDetails,
    stored: Product | null,
  ): Promise<void> {
    const issues: Issue[] = [];
    const added = (now: string | null, before: string | null | undefined) =>
      now !== null && now !== before;
    if (added(next.categoryId, stored?.categoryId)) {
      const category = await this.categories.findById(scope, next.categoryId!);
      if (category?.status !== 'active') issues.push({ field: 'categoryId', code: 'INACTIVE' });
    }
    if (added(next.brandId, stored?.brandId)) {
      const brand = await this.brands.findById(scope, next.brandId!);
      if (brand?.status !== 'active') issues.push({ field: 'brandId', code: 'INACTIVE' });
    }
    if (added(next.taxClassId, stored?.taxClassId)) {
      const taxClass = (await this.taxClasses.list(scope)).find((t) => t.id === next.taxClassId);
      if (taxClass?.status !== 'active') issues.push({ field: 'taxClassId', code: 'INACTIVE' });
    }
    const before = new Set(stored ? unitsOf(stored) : []);
    const unitIds = [...new Set([...unitsOf(next), ...next.packaging.map((p) => p.unitId)])];
    for (const unitId of unitIds.filter((id) => !before.has(id))) {
      const unit = await this.units.findById(scope, unitId);
      if (unit?.status !== 'active') issues.push({ field: `unit:${unitId}`, code: 'INACTIVE' });
    }
    if (issues.length > 0) {
      throw invalid(
        'PRODUCT_REFERENCE_INACTIVE',
        'A referenced record is missing or inactive',
        issues,
      );
    }
  }

  /**
   * An active product is complete and all it refers to is active. The referenced records are
   * written, so a concurrent deactivation of one of them conflicts with this save.
   */
  private async assertActivatable(scope: TenantScope, product: ProductDetails): Promise<void> {
    const issues = activationIssues(product);
    if (issues.length > 0) throw incomplete(issues);
    const inactive: Issue[] = [];
    if ((await this.categories.touchActive(scope, [product.categoryId!])) !== 1) {
      inactive.push({ field: 'categoryId', code: 'INACTIVE' });
    }
    if (product.brandId && (await this.brands.touchActive(scope, [product.brandId])) !== 1) {
      inactive.push({ field: 'brandId', code: 'INACTIVE' });
    }
    const unitIds = unitsOf(product);
    if ((await this.units.touchActive(scope, unitIds)) !== unitIds.length) {
      inactive.push({ field: 'packaging', code: 'UNIT_INACTIVE' });
    }
    if (product.taxClassId) {
      const taxClass = (await this.taxClasses.list(scope)).find((t) => t.id === product.taxClassId);
      if (taxClass?.status !== 'active') inactive.push({ field: 'taxClassId', code: 'INACTIVE' });
    }
    if (inactive.length > 0) {
      throw invalid(
        'PRODUCT_REFERENCE_INACTIVE',
        'A referenced record is missing or inactive',
        inactive,
      );
    }
  }

  private registerBarcodes(scope: TenantScope, product: Product): Promise<void> {
    const codes = product.packaging.flatMap(({ id, barcode }) =>
      barcode ? [{ code: barcode, packagingId: id }] : [],
    );
    return this.codes.register(scope, product.id, codes);
  }

  private async record(
    actor: TenantActor,
    action: string,
    product: Product,
    metadata: Record<string, string | boolean | readonly string[]>,
  ): Promise<void> {
    const entry = auditEntry(actor, action, 'product', product.id, {
      sku: product.sku,
      version: product.version,
      ...metadata,
    });
    await this.audit.recordTenant(actor.tenant.scope, entry);
  }
}
