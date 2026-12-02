import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { conflict, DomainError } from '../../../core/contracts/domain-error';
import type { PageQuery } from '../../../core/contracts/pagination';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { isDuplicateKey, oid } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import { fromStoredValues, toStoredValues } from '../../custom-fields/infrastructure/stored-values';
import { literalPattern, nameKey } from '../domain/common';
import {
  genericKeyOf,
  type PackagingLevel,
  type Product,
  type ProductCodeRepository,
  type ProductFilter,
  type ProductReference,
  type ProductRepository,
  type ProductSort,
  type ProductStatus,
  type ProductWrite,
} from '../domain/product';
import {
  PRODUCT_CODE_MODEL,
  PRODUCT_MODEL,
  type PackagingRecord,
  type ProductCodeRecord,
  type ProductRecord,
} from './catalog.schemas';

const hex = (id: Types.ObjectId | null) => id?.toHexString() ?? null;
const oidOrNull = (id: string | null) => (id ? oid(id) : null);

const toLevel = (row: PackagingRecord): PackagingLevel => ({
  id: row.levelId.toHexString(),
  unitId: row.unitId.toHexString(),
  factor: row.factor,
  sellable: row.sellable,
  purchasable: row.purchasable,
  price: row.price ?? null,
  cost: row.cost ?? null,
  barcode: row.barcode ?? null,
  status: row.status,
  locked: row.locked,
});

const toProduct = (row: Stored<ProductRecord>): Product => ({
  id: row._id.toHexString(),
  name: row.name,
  sku: row.sku,
  genericName: row.genericName,
  brandId: hex(row.brandId),
  categoryId: hex(row.categoryId),
  manufacturer: row.manufacturer,
  dosageForm: row.dosageForm ?? null,
  strength: row.strength,
  description: row.description,
  baseUnitId: hex(row.baseUnitId),
  taxClassId: hex(row.taxClassId),
  tracksBatches: row.tracksBatches ?? true,
  stockStarted: row.stockStarted === true,
  packaging: row.packaging.map(toLevel),
  currency: row.currency ?? null,
  status: row.status,
  version: row.version,
  customFields: fromStoredValues(row.customFields),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});
const orNull = (row: Stored<ProductRecord> | null) => (row ? toProduct(row) : null);

const levelRecord = (level: PackagingLevel): PackagingRecord => ({
  levelId: oid(level.id),
  unitId: oid(level.unitId),
  factor: level.factor,
  sellable: level.sellable,
  purchasable: level.purchasable,
  price: level.price,
  cost: level.cost,
  barcode: level.barcode,
  status: level.status,
  locked: level.locked,
});

const valuesOf = (input: ProductWrite) => ({
  name: input.name,
  nameKey: nameKey(input.name),
  sku: input.sku,
  skuKey: input.sku.toUpperCase(),
  genericName: input.genericName,
  genericKey: genericKeyOf(input.genericName),
  brandId: oidOrNull(input.brandId),
  categoryId: oidOrNull(input.categoryId),
  manufacturer: input.manufacturer,
  dosageForm: input.dosageForm,
  strength: input.strength,
  description: input.description,
  baseUnitId: oidOrNull(input.baseUnitId),
  taxClassId: oidOrNull(input.taxClassId),
  tracksBatches: input.tracksBatches,
  packaging: input.packaging.map(levelRecord),
  currency: input.currency,
  customFields: toStoredValues(input.customFields),
});

const SORT_FIELDS: Record<ProductSort, string> = {
  name: 'nameKey',
  sku: 'skuKey',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
};

async function skuUnique<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict('SKU_TAKEN', 'This SKU is used by another product');
    throw error;
  }
}

@Injectable()
export class MongoProductRepository
  extends TenantScopedRepository<ProductRecord>
  implements ProductRepository
{
  constructor(@InjectModel(PRODUCT_MODEL) model: Model<ProductRecord>) {
    super(model);
  }

  async page(scope: TenantScope, query: PageQuery<ProductSort>, filter: ProductFilter) {
    const conditions: Record<string, unknown>[] = [];
    if (filter.q) {
      const words = literalPattern(nameKey(filter.q));
      const sku = literalPattern(filter.q.trim().toUpperCase());
      conditions.push({
        $or: [
          { nameKey: { $regex: words } },
          { genericKey: { $regex: words } },
          { skuKey: { $regex: sku } },
        ],
      });
    }
    const where = {
      ...(filter.status && { status: filter.status }),
      ...(filter.categoryIds && { categoryId: { $in: filter.categoryIds.map(oid) } }),
      ...(filter.brandId && { brandId: oid(filter.brandId) }),
      ...(filter.dosageForm && { dosageForm: filter.dosageForm }),
      ...(filter.genericName !== undefined && { genericKey: genericKeyOf(filter.genericName) }),
      ...(conditions.length > 0 && { $and: conditions }),
    };
    const page = await this.pageIn(scope, where, { ...query, sortBy: SORT_FIELDS[query.sortBy] });
    return { ...page, items: page.items.map(toProduct) };
  }

  async findById(scope: TenantScope, id: string) {
    return orNull(await this.findOneIn(scope, { _id: oid(id) }));
  }

  async findByIds(scope: TenantScope, ids: readonly string[]) {
    return (await this.findIn(scope, { _id: { $in: ids.map(oid) } })).map(toProduct);
  }

  async existingSkuKeys(scope: TenantScope, skuKeys: readonly string[]) {
    if (skuKeys.length === 0) return [];
    const rows = await this.findIn(scope, { skuKey: { $in: [...skuKeys] } });
    return rows.map((row) => row.skuKey);
  }

  async findBySku(scope: TenantScope, sku: string) {
    return orNull(await this.findOneIn(scope, { skuKey: sku.trim().toUpperCase() }));
  }

  async create(scope: TenantScope, input: ProductWrite & { status: ProductStatus }) {
    const values = { ...valuesOf(input), status: input.status, version: 1 };
    return toProduct(await skuUnique(this.insertIn(scope, values)));
  }

  async update(scope: TenantScope, id: string, expectedVersion: number, input: ProductWrite) {
    const where = { _id: oid(id), version: expectedVersion };
    const values = { ...valuesOf(input), version: expectedVersion + 1 };
    return orNull(await skuUnique(this.updateOneIn(scope, where, values)));
  }

  async setStatus(scope: TenantScope, id: string, expectedVersion: number, status: ProductStatus) {
    const where = { _id: oid(id), version: expectedVersion };
    return orNull(await this.updateOneIn(scope, where, { status, version: expectedVersion + 1 }));
  }

  async recordStockUse(scope: TenantScope, id: string, packagingIds: readonly string[]) {
    const row = await this.findOneIn(scope, { _id: oid(id) });
    if (!row) return null;
    const packaging = row.packaging.map((level) =>
      packagingIds.includes(level.levelId.toHexString()) ? { ...level, locked: true } : level,
    );
    // stockTouchedAt changes every time: an unchanged record would not conflict.
    const values = { packaging, stockStarted: true, stockTouchedAt: new Date() };
    return orNull(await this.updateOneIn(scope, { _id: row._id }, values));
  }

  countActive(scope: TenantScope, reference: ProductReference) {
    if ('unitId' in reference) {
      const unitId = oid(reference.unitId);
      return this.countIn(scope, {
        status: 'active',
        $or: [{ baseUnitId: unitId }, { packaging: { $elemMatch: { unitId, status: 'active' } } }],
      });
    }
    if ('categoryId' in reference) {
      return this.countIn(scope, { status: 'active', categoryId: oid(reference.categoryId) });
    }
    return this.countIn(scope, { status: 'active', brandId: oid(reference.brandId) });
  }
}

const barcodesTaken = (codes: readonly string[]) =>
  new DomainError('conflict', 'BARCODE_TAKEN', 'A barcode is used by another product', {
    codes,
  });

@Injectable()
export class MongoProductCodeRepository
  extends TenantScopedRepository<ProductCodeRecord>
  implements ProductCodeRepository
{
  constructor(@InjectModel(PRODUCT_CODE_MODEL) model: Model<ProductCodeRecord>) {
    super(model);
  }

  async register(
    scope: TenantScope,
    productId: string,
    codes: readonly { code: string; packagingId: string }[],
  ) {
    const product = oid(productId);
    const wanted = codes.map(({ code }) => code);
    const others = await this.findIn(scope, { code: { $in: wanted }, productId: { $ne: product } });
    if (others.length > 0) throw barcodesTaken(others.map(({ code }) => code));

    // Codes the product no longer uses stay registered to it: a barcode is never reused by
    // another product, so a scan can never find the wrong one.
    const own = new Map(
      (await this.findIn(scope, { productId: product })).map((row) => [row.code, row]),
    );
    for (const { code, packagingId } of codes) {
      const existing = own.get(code);
      if (!existing) {
        try {
          await this.insertIn(scope, { code, productId: product, packagingId: oid(packagingId) });
        } catch (error) {
          // Another product registered it after the check above.
          if (isDuplicateKey(error)) throw barcodesTaken([code]);
          throw error;
        }
      } else if (existing.packagingId.toHexString() !== packagingId) {
        await this.updateOneIn(scope, { _id: existing._id }, { packagingId: oid(packagingId) });
      }
    }
  }

  async existingCodes(scope: TenantScope, codes: readonly string[]) {
    if (codes.length === 0) return [];
    return (await this.findIn(scope, { code: { $in: [...codes] } })).map((row) => row.code);
  }

  async find(scope: TenantScope, code: string) {
    const row = await this.findOneIn(scope, { code });
    return row
      ? { productId: row.productId.toHexString(), packagingId: row.packagingId.toHexString() }
      : null;
  }
}
