import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import { tenantOwned } from '../../../infrastructure/database/models/tenant-owned.plugin';
import {
  INVOICE_STATUSES,
  PURCHASE_ORDER_STATUSES,
  RETURN_REASONS,
  type InvoiceStatus,
  type PurchaseOrderStatus,
  type ReturnReason,
  type SupplierStatus,
} from '../domain/procurement';

export const SUPPLIER_MODEL = 'Supplier';
export const PURCHASE_ORDER_MODEL = 'PurchaseOrder';
export const GOODS_RECEIPT_MODEL = 'GoodsReceipt';
export const SUPPLIER_INVOICE_MODEL = 'SupplierInvoice';
export const PURCHASE_RETURN_MODEL = 'PurchaseReturn';

const id = { type: Schema.Types.ObjectId, required: true };
const fixedId = { ...id, immutable: true };
const date = { type: String, match: /^\d{4}-\d{2}-\d{2}$/ };
const whole = { type: Number, required: true, validate: Number.isSafeInteger };
const amount = { ...whole, min: 0 };
const text = (maxlength: number) => ({ type: String, default: '', maxlength });
const strict = { _id: false, strict: 'throw' } as const;

interface CostRecord {
  amount: number;
  perQuantity: number;
}
const costSchema = new Schema({ amount, perQuantity: { ...whole, min: 1 } }, strict);

interface SnapshotRecord {
  code: string;
  name: string;
}
const supplierSnapshotSchema = new Schema(
  { code: { type: String, required: true }, name: { type: String, required: true } },
  strict,
);

const eventSchema = (statuses: readonly string[]) =>
  new Schema(
    {
      status: { type: String, enum: statuses, required: true },
      by: id,
      at: { type: Date, required: true },
    },
    strict,
  );

interface EventRecord<S> {
  status: S;
  by: Types.ObjectId;
  at: Date;
}

/** Index options for `clientRequestId`: unique per company where one was sent. */
const requestIndex = {
  unique: true,
  partialFilterExpression: { clientRequestId: { $type: 'string' } },
} as const;

// Suppliers

export interface SupplierRecord {
  tenantId: Types.ObjectId;
  code: string;
  name: string;
  nameKey: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  taxNumber: string;
  paymentTermsDays: number;
  notes: string;
  status: SupplierStatus;
  version: number;
  lastReferencedAt: Date | null;
}

export const supplierSchema = new Schema(
  {
    code: { type: String, required: true, maxlength: 20, immutable: true },
    name: { type: String, required: true, maxlength: 150 },
    nameKey: { type: String, required: true, maxlength: 150 },
    contactPerson: text(100),
    phone: text(40),
    email: text(150),
    address: text(300),
    city: text(100),
    taxNumber: text(50),
    paymentTermsDays: { ...whole, min: 0, max: 365, default: 0 },
    notes: text(1000),
    status: { type: String, enum: ['active', 'inactive'], required: true },
    version: { type: Number, required: true, default: 1 },
    lastReferencedAt: { type: Date, default: null },
  },
  schemaOptions('suppliers'),
);
tenantOwned(supplierSchema);
supplierSchema.index({ tenantId: 1, code: 1 }, { unique: true });
supplierSchema.index({ tenantId: 1, status: 1, nameKey: 1 });
supplierSchema.index({ tenantId: 1, createdAt: -1 });

// Purchase orders

export interface OrderLineRecord {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  sku: string;
  productName: string;
  tracksBatches: boolean;
  packagingId: Types.ObjectId;
  unitId: Types.ObjectId;
  factor: number;
  basePackagingId: Types.ObjectId;
  baseUnitId: Types.ObjectId;
  quantity: number;
  baseQuantity: number;
  unitCost: number;
  taxRate: number;
  gross: number;
  discount: number;
  net: number;
  tax: number;
  total: number;
  received: number;
}

const orderLineSchema = new Schema(
  {
    productId: id,
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    tracksBatches: { type: Boolean, required: true },
    packagingId: id,
    unitId: id,
    factor: { ...whole, min: 1 },
    basePackagingId: id,
    baseUnitId: id,
    quantity: { ...whole, min: 1 },
    baseQuantity: { ...whole, min: 1 },
    unitCost: amount,
    taxRate: { ...whole, min: 0, max: 10_000 },
    gross: amount,
    discount: amount,
    net: amount,
    tax: amount,
    total: amount,
    received: amount,
  },
  { strict: 'throw' },
);

const totalsSchema = new Schema(
  { subtotal: amount, discount: amount, tax: amount, total: amount },
  strict,
);

export interface PurchaseOrderRecord {
  tenantId: Types.ObjectId;
  number: string;
  status: PurchaseOrderStatus;
  supplierId: Types.ObjectId;
  supplier: SnapshotRecord;
  locationId: Types.ObjectId;
  orderDate: string;
  expectedDate: string | null;
  currency: string;
  note: string;
  lines: OrderLineRecord[];
  totals: { subtotal: number; discount: number; tax: number; total: number };
  history: EventRecord<PurchaseOrderStatus>[];
  cancelReason: string | null;
  clientRequestId: string | null;
  version: number;
  createdBy: Types.ObjectId;
  submittedAt: Date | null;
  closedAt: Date | null;
}

/** Never deleted; every change filters on `version`. Only drafts change their content. */
export const purchaseOrderSchema = new Schema(
  {
    number: { type: String, required: true, immutable: true },
    status: { type: String, enum: PURCHASE_ORDER_STATUSES, required: true },
    supplierId: id,
    supplier: { type: supplierSnapshotSchema, required: true },
    locationId: id,
    orderDate: { ...date, required: true },
    expectedDate: { ...date, default: null },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    note: text(1000),
    lines: { type: [orderLineSchema], required: true },
    totals: { type: totalsSchema, required: true },
    history: { type: [eventSchema(PURCHASE_ORDER_STATUSES)], default: [] },
    cancelReason: { type: String, default: null, maxlength: 500 },
    clientRequestId: { type: String, default: null, maxlength: 64 },
    version: { type: Number, required: true, default: 1 },
    createdBy: fixedId,
    submittedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
  },
  schemaOptions('purchase_orders'),
);
tenantOwned(purchaseOrderSchema);
purchaseOrderSchema.index({ tenantId: 1, number: 1 }, { unique: true });
purchaseOrderSchema.index({ tenantId: 1, clientRequestId: 1 }, requestIndex);
purchaseOrderSchema.index({ tenantId: 1, locationId: 1, status: 1, createdAt: -1 });
purchaseOrderSchema.index({ tenantId: 1, supplierId: 1, createdAt: -1 });
purchaseOrderSchema.index({ tenantId: 1, createdAt: -1 });
purchaseOrderSchema.index({ tenantId: 1, orderDate: -1 });

// Goods received notes

export interface ReceiptLineRecord {
  _id: Types.ObjectId;
  purchaseOrderLineId: Types.ObjectId;
  productId: Types.ObjectId;
  sku: string;
  productName: string;
  packagingId: Types.ObjectId;
  unitId: Types.ObjectId;
  factor: number;
  basePackagingId: Types.ObjectId;
  baseUnitId: Types.ObjectId;
  quantity: number;
  baseQuantity: number;
  batchId: Types.ObjectId | null;
  batchNumber: string | null;
  expiryDate: string | null;
  manufacturingDate: string | null;
  cost: CostRecord;
  value: number;
  invoiced: number;
  returned: number;
}

const receiptLineSchema = new Schema(
  {
    purchaseOrderLineId: id,
    productId: id,
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    packagingId: id,
    unitId: id,
    factor: { ...whole, min: 1 },
    basePackagingId: id,
    baseUnitId: id,
    quantity: { ...whole, min: 1 },
    baseQuantity: { ...whole, min: 1 },
    batchId: { type: Schema.Types.ObjectId, default: null },
    batchNumber: { type: String, default: null },
    expiryDate: { ...date, default: null },
    manufacturingDate: { ...date, default: null },
    cost: { type: costSchema, required: true },
    value: amount,
    invoiced: amount,
    returned: amount,
  },
  { strict: 'throw' },
);

export interface GoodsReceiptRecord {
  tenantId: Types.ObjectId;
  number: string;
  status: 'posted';
  purchaseOrderId: Types.ObjectId;
  purchaseOrderNumber: string;
  supplierId: Types.ObjectId;
  supplier: SnapshotRecord;
  locationId: Types.ObjectId;
  receivedDate: string;
  supplierReference: string;
  note: string;
  currency: string;
  lines: ReceiptLineRecord[];
  totalValue: number;
  clientRequestId: string | null;
  version: number;
  postedBy: Types.ObjectId;
  postedAt: Date;
}

/** Posted at once. Only the invoiced and returned counters of its lines change afterwards. */
export const goodsReceiptSchema = new Schema(
  {
    number: { type: String, required: true, immutable: true },
    status: { type: String, enum: ['posted'], required: true },
    purchaseOrderId: fixedId,
    purchaseOrderNumber: { type: String, required: true, immutable: true },
    supplierId: fixedId,
    supplier: { type: supplierSnapshotSchema, required: true },
    locationId: fixedId,
    receivedDate: { ...date, required: true, immutable: true },
    supplierReference: text(60),
    note: text(500),
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    lines: { type: [receiptLineSchema], required: true },
    totalValue: amount,
    clientRequestId: { type: String, default: null, maxlength: 64 },
    version: { type: Number, required: true, default: 1 },
    postedBy: fixedId,
    postedAt: { type: Date, required: true, immutable: true },
  },
  schemaOptions('goods_receipts'),
);
tenantOwned(goodsReceiptSchema);
goodsReceiptSchema.index({ tenantId: 1, number: 1 }, { unique: true });
goodsReceiptSchema.index({ tenantId: 1, clientRequestId: 1 }, requestIndex);
goodsReceiptSchema.index({ tenantId: 1, purchaseOrderId: 1, postedAt: 1 });
goodsReceiptSchema.index({ tenantId: 1, supplierId: 1, postedAt: -1 });
goodsReceiptSchema.index({ tenantId: 1, locationId: 1, postedAt: -1 });
goodsReceiptSchema.index({ tenantId: 1, postedAt: -1 });

// Supplier invoices

export interface InvoiceLineRecord {
  _id: Types.ObjectId;
  goodsReceiptId: Types.ObjectId;
  goodsReceiptNumber: string;
  goodsReceiptLineId: Types.ObjectId;
  productId: Types.ObjectId;
  sku: string;
  productName: string;
  baseUnitId: Types.ObjectId;
  batchNumber: string | null;
  quantity: number;
  amount: number;
  tax: number;
  expectedAmount: number;
}

const invoiceLineSchema = new Schema(
  {
    goodsReceiptId: id,
    goodsReceiptNumber: { type: String, required: true },
    goodsReceiptLineId: id,
    productId: id,
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    baseUnitId: id,
    batchNumber: { type: String, default: null },
    quantity: { ...whole, min: 1 },
    amount,
    tax: amount,
    expectedAmount: amount,
  },
  { strict: 'throw' },
);

export interface SupplierInvoiceRecord {
  tenantId: Types.ObjectId;
  invoiceNumber: string;
  invoiceKey: string;
  /** `invoiceKey` while the invoice is not cancelled; null after. Unique per supplier. */
  activeKey: string | null;
  status: InvoiceStatus;
  supplierId: Types.ObjectId;
  supplier: SnapshotRecord;
  purchaseOrderId: Types.ObjectId;
  purchaseOrderNumber: string;
  locationId: Types.ObjectId;
  goodsReceiptIds: Types.ObjectId[];
  invoiceDate: string;
  dueDate: string | null;
  currency: string;
  note: string;
  lines: InvoiceLineRecord[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paidAmount: number;
  history: EventRecord<InvoiceStatus>[];
  cancelReason: string | null;
  clientRequestId: string | null;
  version: number;
  createdBy: Types.ObjectId;
  postedAt: Date | null;
}

export const supplierInvoiceSchema = new Schema(
  {
    invoiceNumber: { type: String, required: true, maxlength: 60 },
    invoiceKey: { type: String, required: true, maxlength: 60 },
    activeKey: { type: String, default: null, maxlength: 60 },
    status: { type: String, enum: INVOICE_STATUSES, required: true },
    supplierId: fixedId,
    supplier: { type: supplierSnapshotSchema, required: true },
    purchaseOrderId: fixedId,
    purchaseOrderNumber: { type: String, required: true, immutable: true },
    locationId: fixedId,
    goodsReceiptIds: { type: [Schema.Types.ObjectId], default: [] },
    invoiceDate: { ...date, required: true },
    dueDate: { ...date, default: null },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    note: text(1000),
    lines: { type: [invoiceLineSchema], required: true },
    subtotal: amount,
    discount: amount,
    tax: amount,
    total: amount,
    paidAmount: { ...amount, default: 0 },
    history: { type: [eventSchema(INVOICE_STATUSES)], default: [] },
    cancelReason: { type: String, default: null, maxlength: 500 },
    clientRequestId: { type: String, default: null, maxlength: 64 },
    version: { type: Number, required: true, default: 1 },
    createdBy: fixedId,
    postedAt: { type: Date, default: null },
  },
  schemaOptions('supplier_invoices'),
);
tenantOwned(supplierInvoiceSchema);
// A supplier's invoice number is unique in the company, cancelled invoices excepted.
supplierInvoiceSchema.index(
  { tenantId: 1, supplierId: 1, activeKey: 1 },
  { unique: true, partialFilterExpression: { activeKey: { $type: 'string' } } },
);
supplierInvoiceSchema.index({ tenantId: 1, clientRequestId: 1 }, requestIndex);
supplierInvoiceSchema.index({ tenantId: 1, purchaseOrderId: 1 });
supplierInvoiceSchema.index({ tenantId: 1, supplierId: 1, invoiceDate: -1 });
supplierInvoiceSchema.index({ tenantId: 1, locationId: 1, status: 1, invoiceDate: -1 });
supplierInvoiceSchema.index({ tenantId: 1, createdAt: -1 });

// Purchase returns

export interface ReturnLineRecord {
  _id: Types.ObjectId;
  goodsReceiptLineId: Types.ObjectId;
  productId: Types.ObjectId;
  sku: string;
  productName: string;
  basePackagingId: Types.ObjectId;
  baseUnitId: Types.ObjectId;
  batchId: Types.ObjectId | null;
  batchNumber: string | null;
  expiryDate: string | null;
  quantity: number;
  cost: CostRecord;
  value: number;
}

const returnLineSchema = new Schema(
  {
    goodsReceiptLineId: id,
    productId: id,
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    basePackagingId: id,
    baseUnitId: id,
    batchId: { type: Schema.Types.ObjectId, default: null },
    batchNumber: { type: String, default: null },
    expiryDate: { ...date, default: null },
    quantity: { ...whole, min: 1 },
    cost: { type: costSchema, required: true },
    value: amount,
  },
  { strict: 'throw' },
);

export interface PurchaseReturnRecord {
  tenantId: Types.ObjectId;
  number: string;
  status: 'posted';
  supplierId: Types.ObjectId;
  supplier: SnapshotRecord;
  goodsReceiptId: Types.ObjectId;
  goodsReceiptNumber: string;
  purchaseOrderId: Types.ObjectId;
  purchaseOrderNumber: string;
  locationId: Types.ObjectId;
  returnDate: string;
  reason: ReturnReason;
  note: string;
  currency: string;
  lines: ReturnLineRecord[];
  totalValue: number;
  clientRequestId: string | null;
  postedBy: Types.ObjectId;
  postedAt: Date;
}

/** Posted at once, never changed. */
export const purchaseReturnSchema = new Schema(
  {
    number: { type: String, required: true, immutable: true },
    status: { type: String, enum: ['posted'], required: true },
    supplierId: fixedId,
    supplier: { type: supplierSnapshotSchema, required: true },
    goodsReceiptId: fixedId,
    goodsReceiptNumber: { type: String, required: true },
    purchaseOrderId: fixedId,
    purchaseOrderNumber: { type: String, required: true },
    locationId: fixedId,
    returnDate: { ...date, required: true },
    reason: { type: String, enum: RETURN_REASONS, required: true },
    note: text(500),
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    lines: { type: [returnLineSchema], required: true },
    totalValue: amount,
    clientRequestId: { type: String, default: null, maxlength: 64 },
    postedBy: fixedId,
    postedAt: { type: Date, required: true },
  },
  schemaOptions('purchase_returns'),
);
tenantOwned(purchaseReturnSchema);
purchaseReturnSchema.index({ tenantId: 1, number: 1 }, { unique: true });
purchaseReturnSchema.index({ tenantId: 1, clientRequestId: 1 }, requestIndex);
purchaseReturnSchema.index({ tenantId: 1, goodsReceiptId: 1 });
purchaseReturnSchema.index({ tenantId: 1, supplierId: 1, postedAt: -1 });
purchaseReturnSchema.index({ tenantId: 1, locationId: 1, postedAt: -1 });
purchaseReturnSchema.index({ tenantId: 1, postedAt: -1 });

export const PROCUREMENT_MODELS = [
  { name: SUPPLIER_MODEL, schema: supplierSchema },
  { name: PURCHASE_ORDER_MODEL, schema: purchaseOrderSchema },
  { name: GOODS_RECEIPT_MODEL, schema: goodsReceiptSchema },
  { name: SUPPLIER_INVOICE_MODEL, schema: supplierInvoiceSchema },
  { name: PURCHASE_RETURN_MODEL, schema: purchaseReturnSchema },
];
