import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import { tenantOwned } from '../../../infrastructure/database/models/tenant-owned.plugin';
import {
  customFieldsPath,
  type StoredCustomFields,
} from '../../custom-fields/infrastructure/stored-values';
import { MAX_CATEGORY_DEPTH } from '../domain/category';
import type { ActiveStatus } from '../domain/common';
import {
  DOSAGE_FORMS,
  MAX_AMOUNT,
  PRODUCT_TEXT,
  type DosageForm,
  type ProductStatus,
} from '../domain/product';
import { MAX_FACTOR } from '../domain/quantity';
import { UNIT_CODE } from '../domain/unit';

export const UNIT_MODEL = 'Unit';
export const BRAND_MODEL = 'Brand';
export const CATEGORY_MODEL = 'Category';
export const PRODUCT_MODEL = 'Product';
export const PRODUCT_CODE_MODEL = 'ProductCode';

const status = { type: String, enum: ['active', 'inactive'], default: 'active', required: true };
const text = (maxlength: number) => ({ type: String, default: '', trim: true, maxlength });
/** Written by records that depend on this one, so that their writes conflict with a deactivation. */
const referencedAt = { type: Date };

export interface UnitRecord {
  tenantId: Types.ObjectId;
  code: string;
  name: string;
  status: ActiveStatus;
  lastReferencedAt?: Date;
}

export const unitSchema = new Schema(
  {
    code: { type: String, required: true, match: UNIT_CODE, immutable: true },
    name: { type: String, required: true, trim: true, maxlength: 50 },
    status,
    lastReferencedAt: referencedAt,
  },
  schemaOptions('units'),
);
tenantOwned(unitSchema);
unitSchema.index({ tenantId: 1, code: 1 }, { unique: true });

export interface BrandRecord {
  tenantId: Types.ObjectId;
  name: string;
  nameKey: string;
  status: ActiveStatus;
  lastReferencedAt?: Date;
}

export const brandSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    nameKey: { type: String, required: true, maxlength: 100 },
    status,
    lastReferencedAt: referencedAt,
  },
  schemaOptions('brands'),
);
tenantOwned(brandSchema);
brandSchema.index({ tenantId: 1, nameKey: 1 }, { unique: true });
brandSchema.index({ tenantId: 1, status: 1, nameKey: 1 });

export interface CategoryRecord {
  tenantId: Types.ObjectId;
  name: string;
  nameKey: string;
  description: string;
  parentId: Types.ObjectId | null;
  ancestorIds: Types.ObjectId[];
  depth: number;
  status: ActiveStatus;
  customFields?: StoredCustomFields;
  lastReferencedAt?: Date;
}

export const categorySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    nameKey: { type: String, required: true, maxlength: 100 },
    description: text(500),
    parentId: { type: Schema.Types.ObjectId, default: null },
    ancestorIds: { type: [Schema.Types.ObjectId], default: [] },
    depth: { type: Number, required: true, min: 1, max: MAX_CATEGORY_DEPTH },
    status,
    customFields: customFieldsPath,
    lastReferencedAt: referencedAt,
  },
  schemaOptions('categories'),
);
tenantOwned(categorySchema);
categorySchema.index({ tenantId: 1, parentId: 1, nameKey: 1 }, { unique: true });
categorySchema.index({ tenantId: 1, ancestorIds: 1 });
categorySchema.index({ tenantId: 1, status: 1 });

export interface PackagingRecord {
  levelId: Types.ObjectId;
  unitId: Types.ObjectId;
  factor: number;
  sellable: boolean;
  purchasable: boolean;
  price: number | null;
  cost: number | null;
  barcode: string | null;
  status: ActiveStatus;
  locked: boolean;
}

const amount = {
  type: Number,
  default: null,
  min: 0,
  max: MAX_AMOUNT,
  validate: (value: number | null) => value === null || Number.isSafeInteger(value),
};

const packagingSchema = new Schema(
  {
    levelId: { type: Schema.Types.ObjectId, required: true },
    unitId: { type: Schema.Types.ObjectId, required: true },
    factor: { type: Number, required: true, min: 1, max: MAX_FACTOR, validate: Number.isInteger },
    sellable: { type: Boolean, required: true },
    purchasable: { type: Boolean, required: true },
    price: amount,
    cost: amount,
    barcode: { type: String, default: null, maxlength: 64 },
    status,
    locked: { type: Boolean, default: false, required: true },
  },
  { _id: false, id: false, strict: 'throw' },
);

export interface ProductRecord {
  tenantId: Types.ObjectId;
  name: string;
  nameKey: string;
  sku: string;
  skuKey: string;
  genericName: string;
  genericKey: string;
  brandId: Types.ObjectId | null;
  categoryId: Types.ObjectId | null;
  manufacturer: string;
  dosageForm: DosageForm | null;
  strength: string;
  description: string;
  baseUnitId: Types.ObjectId | null;
  taxClassId: Types.ObjectId | null;
  /** Missing in products saved before phase 3c: true. */
  tracksBatches?: boolean;
  stockStarted?: boolean;
  stockTouchedAt?: Date;
  packaging: PackagingRecord[];
  currency: string | null;
  status: ProductStatus;
  version: number;
  customFields?: StoredCustomFields;
}

export const productSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: PRODUCT_TEXT.name },
    nameKey: { type: String, required: true },
    sku: { type: String, required: true, maxlength: 40 },
    skuKey: { type: String, required: true, maxlength: 40 },
    genericName: text(PRODUCT_TEXT.genericName),
    genericKey: { type: String, default: '' },
    brandId: { type: Schema.Types.ObjectId, default: null },
    categoryId: { type: Schema.Types.ObjectId, default: null },
    manufacturer: text(PRODUCT_TEXT.manufacturer),
    dosageForm: { type: String, enum: DOSAGE_FORMS, default: null },
    strength: text(PRODUCT_TEXT.strength),
    description: text(PRODUCT_TEXT.description),
    baseUnitId: { type: Schema.Types.ObjectId, default: null },
    taxClassId: { type: Schema.Types.ObjectId, default: null },
    tracksBatches: { type: Boolean, default: true },
    stockStarted: { type: Boolean },
    stockTouchedAt: { type: Date },
    packaging: { type: [packagingSchema], default: [] },
    currency: { type: String, default: null, match: /^[A-Z]{3}$/ },
    status: { type: String, enum: ['draft', 'active', 'inactive'], required: true },
    version: { type: Number, required: true, min: 1 },
    customFields: customFieldsPath,
  },
  schemaOptions('products'),
);
tenantOwned(productSchema);
productSchema.index({ tenantId: 1, skuKey: 1 }, { unique: true });
productSchema.index({ tenantId: 1, status: 1, nameKey: 1 });
productSchema.index({ tenantId: 1, genericKey: 1 });
productSchema.index({ tenantId: 1, categoryId: 1, status: 1 });
productSchema.index({ tenantId: 1, brandId: 1, status: 1 });
productSchema.index({ tenantId: 1, 'packaging.unitId': 1, status: 1 });
productSchema.index({ tenantId: 1, baseUnitId: 1, status: 1 });

export interface ProductCodeRecord {
  tenantId: Types.ObjectId;
  code: string;
  productId: Types.ObjectId;
  packagingId: Types.ObjectId;
}

/** One record per barcode, so that the database itself keeps barcodes unique in a company. */
export const productCodeSchema = new Schema(
  {
    code: { type: String, required: true, maxlength: 64, immutable: true },
    productId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    packagingId: { type: Schema.Types.ObjectId, required: true },
  },
  schemaOptions('product_codes'),
);
tenantOwned(productCodeSchema);
productCodeSchema.index({ tenantId: 1, code: 1 }, { unique: true });
productCodeSchema.index({ tenantId: 1, productId: 1 });

export const CATALOG_MODELS = [
  { name: UNIT_MODEL, schema: unitSchema },
  { name: BRAND_MODEL, schema: brandSchema },
  { name: CATEGORY_MODEL, schema: categorySchema },
  { name: PRODUCT_MODEL, schema: productSchema },
  { name: PRODUCT_CODE_MODEL, schema: productCodeSchema },
];
