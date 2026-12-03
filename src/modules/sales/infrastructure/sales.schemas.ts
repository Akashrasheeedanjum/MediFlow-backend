import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import { tenantOwned } from '../../../infrastructure/database/models/tenant-owned.plugin';
import {
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  RETURN_CONDITIONS,
  SALE_RETURN_REASONS,
  SALE_STATUSES,
  type CustomerStatus,
  type PaymentMethod,
  type PaymentStatus,
  type ReturnCondition,
  type SaleReturnReason,
  type SaleStatus,
} from '../domain/sales';

export const CUSTOMER_MODEL = 'Customer';
export const SALE_MODEL = 'Sale';
export const SALE_RETURN_MODEL = 'SaleReturn';

const id = { type: Schema.Types.ObjectId, required: true };
const fixedId = { ...id, immutable: true };
const optionalId = { type: Schema.Types.ObjectId, default: null };
const date = { type: String, match: /^\d{4}-\d{2}-\d{2}$/ };
const whole = { type: Number, required: true, validate: Number.isSafeInteger };
const amount = { ...whole, min: 0 };
const text = (maxlength: number) => ({ type: String, default: '', maxlength });
const strict = { _id: false, strict: 'throw' } as const;
const currency = { type: String, required: true, match: /^[A-Z]{3}$/ };
const requestIndex = {
  unique: true,
  partialFilterExpression: { clientRequestId: { $type: 'string' } },
} as const;

export interface CostRecord {
  amount: number;
  perQuantity: number;
}
const costSchema = new Schema({ amount, perQuantity: { ...whole, min: 1 } }, strict);

// Customers

export interface CustomerRecord {
  tenantId: Types.ObjectId;
  code: string;
  name: string;
  nameKey: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  taxNumber: string;
  notes: string;
  status: CustomerStatus;
  version: number;
  lastReferencedAt: Date | null;
}

export const customerSchema = new Schema(
  {
    code: { type: String, required: true, maxlength: 20, immutable: true },
    name: { type: String, required: true, maxlength: 150 },
    nameKey: { type: String, required: true, maxlength: 150 },
    phone: text(40),
    email: text(150),
    address: text(300),
    city: text(100),
    taxNumber: text(50),
    notes: text(1000),
    status: { type: String, enum: ['active', 'inactive'], required: true },
    version: { type: Number, required: true, default: 1 },
    lastReferencedAt: { type: Date, default: null },
  },
  schemaOptions('customers'),
);
tenantOwned(customerSchema);
customerSchema.index({ tenantId: 1, code: 1 }, { unique: true });
customerSchema.index({ tenantId: 1, status: 1, nameKey: 1 });
customerSchema.index({ tenantId: 1, phone: 1 });
customerSchema.index({ tenantId: 1, createdAt: -1 });

// Shared parts

export interface CustomerSnapshotRecord {
  code: string;
  name: string;
  phone: string;
  email: string;
  taxNumber: string;
}
const customerSnapshotSchema = new Schema(
  {
    code: { type: String, required: true },
    name: { type: String, required: true },
    phone: { type: String, default: '' },
    email: { type: String, default: '' },
    taxNumber: { type: String, default: '' },
  },
  strict,
);

export interface LocationSnapshotRecord {
  code: string;
  name: string;
  phone: string;
  address: string;
  city: string;
}
const locationSnapshotSchema = new Schema(
  {
    code: { type: String, required: true },
    name: { type: String, required: true },
    phone: { type: String, default: '' },
    address: { type: String, default: '' },
    city: { type: String, default: '' },
  },
  strict,
);

// Sales

export interface SaleLineRecord {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  sku: string;
  productName: string;
  barcode: string | null;
  packagingId: Types.ObjectId;
  unitId: Types.ObjectId;
  factor: number;
  basePackagingId: Types.ObjectId;
  baseUnitId: Types.ObjectId;
  tracksBatches: boolean;
  quantity: number;
  baseQuantity: number;
  unitPrice: number;
  gross: number;
  lineDiscount: number;
  saleDiscount: number;
  taxClassId: Types.ObjectId | null;
  taxRate: number;
  tax: number;
  total: number;
  batchId: Types.ObjectId | null;
  batchNumber: string | null;
  expiryDate: string | null;
  cost: CostRecord | null;
  returned: number;
  returnedValue: number;
}

/** Everything but `returned` and `returnedValue` is a copy made at the sale and never changes. */
const saleLineSchema = new Schema(
  {
    productId: id,
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    barcode: { type: String, default: null },
    packagingId: id,
    unitId: id,
    factor: { ...whole, min: 1 },
    basePackagingId: id,
    baseUnitId: id,
    tracksBatches: { type: Boolean, required: true },
    quantity: { ...whole, min: 1 },
    baseQuantity: { ...whole, min: 1 },
    unitPrice: amount,
    gross: amount,
    lineDiscount: amount,
    saleDiscount: amount,
    taxClassId: optionalId,
    taxRate: { ...whole, min: 0, max: 10_000 },
    tax: amount,
    total: amount,
    batchId: optionalId,
    batchNumber: { type: String, default: null },
    expiryDate: { ...date, default: null },
    cost: { type: costSchema, default: null },
    returned: amount,
    returnedValue: amount,
  },
  { strict: 'throw' },
);

export interface PaymentRecord {
  _id: Types.ObjectId;
  kind: 'payment' | 'refund';
  method: PaymentMethod;
  amount: number;
  reference: string;
  saleReturnId: Types.ObjectId | null;
  recordedBy: Types.ObjectId;
  recordedAt: Date;
}

const paymentSchema = new Schema(
  {
    kind: { type: String, enum: ['payment', 'refund'], required: true },
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    amount: { ...whole, min: 1 },
    reference: text(100),
    saleReturnId: optionalId,
    recordedBy: id,
    recordedAt: { type: Date, required: true },
  },
  { strict: 'throw' },
);

export interface SaleEventRecord {
  status: SaleStatus;
  by: Types.ObjectId;
  at: Date;
}

const eventSchema = new Schema(
  {
    status: { type: String, enum: SALE_STATUSES, required: true },
    by: id,
    at: { type: Date, required: true },
  },
  strict,
);

export interface SaleRecord {
  tenantId: Types.ObjectId;
  number: string;
  status: SaleStatus;
  locationId: Types.ObjectId;
  location: LocationSnapshotRecord;
  customerId: Types.ObjectId | null;
  customer: CustomerSnapshotRecord | null;
  saleDate: string;
  currency: string;
  pricesIncludeTax: boolean;
  taxRounding: 'line' | 'document';
  lines: SaleLineRecord[];
  subtotal: number;
  discount: number;
  saleDiscount: number;
  tax: number;
  total: number;
  returnedAmount: number;
  paidAmount: number;
  paymentStatus: PaymentStatus;
  payments: PaymentRecord[];
  note: string;
  history: SaleEventRecord[];
  cancelReason: string | null;
  clientRequestId: string | null;
  version: number;
  createdBy: Types.ObjectId;
  postedBy: Types.ObjectId;
  postedAt: Date;
}

/**
 * Posted at once and never deleted. Prices, taxes and snapshots never change; only returns,
 * payments and a cancellation update a sale, each filtered on `version`.
 */
export const saleSchema = new Schema(
  {
    number: { type: String, required: true, immutable: true },
    status: { type: String, enum: SALE_STATUSES, required: true },
    locationId: fixedId,
    location: { type: locationSnapshotSchema, required: true, immutable: true },
    customerId: { ...optionalId, immutable: true },
    customer: { type: customerSnapshotSchema, default: null, immutable: true },
    saleDate: { ...date, required: true, immutable: true },
    currency: { ...currency, immutable: true },
    pricesIncludeTax: { type: Boolean, required: true, immutable: true },
    taxRounding: { type: String, enum: ['line', 'document'], required: true, immutable: true },
    lines: { type: [saleLineSchema], required: true },
    subtotal: { ...amount, immutable: true },
    discount: { ...amount, immutable: true },
    saleDiscount: { ...amount, immutable: true },
    tax: { ...amount, immutable: true },
    total: { ...amount, immutable: true },
    returnedAmount: amount,
    paidAmount: amount,
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, required: true },
    payments: { type: [paymentSchema], default: [] },
    note: text(500),
    history: { type: [eventSchema], default: [] },
    cancelReason: { type: String, default: null, maxlength: 500 },
    clientRequestId: { type: String, default: null, maxlength: 64 },
    version: { type: Number, required: true, default: 1 },
    createdBy: fixedId,
    postedBy: fixedId,
    postedAt: { type: Date, required: true, immutable: true },
  },
  schemaOptions('sales'),
);
tenantOwned(saleSchema);
saleSchema.index({ tenantId: 1, number: 1 }, { unique: true });
saleSchema.index({ tenantId: 1, clientRequestId: 1 }, requestIndex);
saleSchema.index({ tenantId: 1, locationId: 1, saleDate: -1 });
saleSchema.index({ tenantId: 1, customerId: 1, postedAt: -1 });
saleSchema.index({ tenantId: 1, postedBy: 1, saleDate: -1 });
saleSchema.index({ tenantId: 1, paymentStatus: 1, saleDate: -1 });
saleSchema.index({ tenantId: 1, saleDate: -1 });
saleSchema.index({ tenantId: 1, postedAt: -1 });

// Sales returns

export interface SaleReturnLineRecord {
  _id: Types.ObjectId;
  saleLineId: Types.ObjectId;
  productId: Types.ObjectId;
  sku: string;
  productName: string;
  basePackagingId: Types.ObjectId;
  baseUnitId: Types.ObjectId;
  batchId: Types.ObjectId | null;
  batchNumber: string | null;
  expiryDate: string | null;
  quantity: number;
  condition: ReturnCondition;
  value: number;
  cost: CostRecord | null;
}

const saleReturnLineSchema = new Schema(
  {
    saleLineId: id,
    productId: id,
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    basePackagingId: id,
    baseUnitId: id,
    batchId: optionalId,
    batchNumber: { type: String, default: null },
    expiryDate: { ...date, default: null },
    quantity: { ...whole, min: 1 },
    condition: { type: String, enum: RETURN_CONDITIONS, required: true },
    value: amount,
    cost: { type: costSchema, default: null },
  },
  { strict: 'throw' },
);

export interface SaleReturnRecord {
  tenantId: Types.ObjectId;
  number: string;
  status: 'posted';
  saleId: Types.ObjectId;
  saleNumber: string;
  locationId: Types.ObjectId;
  customerId: Types.ObjectId | null;
  customer: CustomerSnapshotRecord | null;
  returnDate: string;
  reason: SaleReturnReason;
  note: string;
  currency: string;
  lines: SaleReturnLineRecord[];
  totalValue: number;
  refundAmount: number;
  refundMethod: PaymentMethod | null;
  refundReference: string;
  clientRequestId: string | null;
  postedBy: Types.ObjectId;
  postedAt: Date;
}

/** Posted at once, never changed. */
export const saleReturnSchema = new Schema(
  {
    number: { type: String, required: true, immutable: true },
    status: { type: String, enum: ['posted'], required: true, immutable: true },
    saleId: fixedId,
    saleNumber: { type: String, required: true, immutable: true },
    locationId: fixedId,
    customerId: { ...optionalId, immutable: true },
    customer: { type: customerSnapshotSchema, default: null, immutable: true },
    returnDate: { ...date, required: true, immutable: true },
    reason: { type: String, enum: SALE_RETURN_REASONS, required: true },
    note: text(500),
    currency,
    lines: { type: [saleReturnLineSchema], required: true },
    totalValue: amount,
    refundAmount: amount,
    refundMethod: { type: String, enum: [...PAYMENT_METHODS, null], default: null },
    refundReference: text(100),
    clientRequestId: { type: String, default: null, maxlength: 64 },
    postedBy: fixedId,
    postedAt: { type: Date, required: true, immutable: true },
  },
  schemaOptions('sale_returns'),
);
tenantOwned(saleReturnSchema);
saleReturnSchema.index({ tenantId: 1, number: 1 }, { unique: true });
saleReturnSchema.index({ tenantId: 1, clientRequestId: 1 }, requestIndex);
saleReturnSchema.index({ tenantId: 1, saleId: 1 });
saleReturnSchema.index({ tenantId: 1, customerId: 1, postedAt: -1 });
saleReturnSchema.index({ tenantId: 1, locationId: 1, postedAt: -1 });
saleReturnSchema.index({ tenantId: 1, postedAt: -1 });

export const SALES_MODELS = [
  { name: CUSTOMER_MODEL, schema: customerSchema },
  { name: SALE_MODEL, schema: saleSchema },
  { name: SALE_RETURN_MODEL, schema: saleReturnSchema },
];
