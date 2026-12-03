import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { BatchCost } from '../../inventory/domain/batch';

/**
 * Phase 4: suppliers, purchase orders, goods received notes (GRN), supplier invoices and purchase
 * returns. Amounts are integers in minor units of the company currency (D-11). Quantities on
 * receipts, invoices and returns are whole base units; purchase order lines keep the packaging
 * level they were ordered in.
 */

// Suppliers

export type SupplierStatus = 'active' | 'inactive';
export const SUPPLIER_CODE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
export const SUPPLIER_TEXT = {
  name: 150,
  contactPerson: 100,
  phone: 40,
  email: 150,
  address: 300,
  city: 100,
  taxNumber: 50,
  notes: 1000,
} as const;
export const MAX_PAYMENT_TERMS_DAYS = 365;

export interface SupplierDetails {
  readonly name: string;
  readonly contactPerson: string;
  readonly phone: string;
  readonly email: string;
  readonly address: string;
  readonly city: string;
  readonly taxNumber: string;
  /** Days after the invoice date that payment is due. */
  readonly paymentTermsDays: number;
  readonly notes: string;
}

export interface Supplier extends SupplierDetails {
  readonly id: string;
  /** Unique in the company, upper case. Never changes. */
  readonly code: string;
  readonly status: SupplierStatus;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface SupplierFilter {
  q?: string;
  status?: SupplierStatus;
  city?: string;
}

export type SupplierSort = 'name' | 'code' | 'createdAt';

export abstract class SupplierRepository {
  abstract page(
    scope: TenantScope,
    query: PageQuery<SupplierSort>,
    filter: SupplierFilter,
  ): Promise<Page<Supplier>>;
  abstract findById(scope: TenantScope, id: string): Promise<Supplier | null>;
  abstract findByIds(scope: TenantScope, ids: readonly string[]): Promise<Supplier[]>;
  /** Throws `SUPPLIER_CODE_TAKEN` when the code exists in the company. */
  abstract create(
    scope: TenantScope,
    input: SupplierDetails & { code: string; status: SupplierStatus },
  ): Promise<Supplier>;
  /** Null when the supplier changed since `expectedVersion`. */
  abstract update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    change: Partial<SupplierDetails> & { status?: SupplierStatus },
  ): Promise<Supplier | null>;
  /**
   * Writes the supplier, so that a document referring to it and a deletion of it never both
   * commit. False when it does not exist.
   */
  abstract touch(scope: TenantScope, id: string): Promise<boolean>;
  abstract delete(scope: TenantScope, id: string): Promise<boolean>;
}

// Shared document parts

export interface SupplierSnapshot {
  readonly code: string;
  readonly name: string;
}

export interface DocumentEvent<S extends string> {
  readonly status: S;
  readonly by: string;
  readonly at: Date;
}

/** Copies of the catalog at the time of the document, so later changes never alter history. */
export interface ProductSnapshot {
  readonly productId: string;
  readonly sku: string;
  readonly productName: string;
  readonly packagingId: string;
  readonly unitId: string;
  readonly factor: number;
  readonly basePackagingId: string;
  readonly baseUnitId: string;
}

// Purchase orders

export const PURCHASE_ORDER_STATUSES = [
  'draft',
  'submitted',
  'partially_received',
  'received',
  'cancelled',
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];
export const RECEIVABLE_STATUSES: readonly PurchaseOrderStatus[] = [
  'submitted',
  'partially_received',
];

export interface LineAmounts {
  /** Quantity × unit cost. */
  readonly gross: number;
  readonly discount: number;
  /** Gross − discount. Cost of the line without tax. */
  readonly net: number;
  readonly tax: number;
  /** Net + tax. */
  readonly total: number;
}

export interface DocumentTotals {
  readonly subtotal: number;
  readonly discount: number;
  readonly tax: number;
  readonly total: number;
}

export interface PurchaseOrderLine extends ProductSnapshot, LineAmounts {
  readonly id: string;
  readonly tracksBatches: boolean;
  /** As ordered, in the packaging level. */
  readonly quantity: number;
  /** Whole base units. */
  readonly baseQuantity: number;
  /** Cost of one packaging level, minor units. */
  readonly unitCost: number;
  /** 1 basis point is 0.01 %. */
  readonly taxRate: number;
  /** Received so far, whole base units. */
  readonly received: number;
}

export const remainingOf = (line: PurchaseOrderLine): number => line.baseQuantity - line.received;

/** Exact cost of the line's base units without tax: `net` for `baseQuantity` base units. */
export const lineCost = (line: PurchaseOrderLine): BatchCost => ({
  amount: line.net,
  perQuantity: line.baseQuantity,
});

export interface PurchaseOrder {
  readonly id: string;
  readonly number: string;
  readonly status: PurchaseOrderStatus;
  readonly supplierId: string;
  readonly supplier: SupplierSnapshot;
  readonly locationId: string;
  /** YYYY-MM-DD. */
  readonly orderDate: string;
  readonly expectedDate: string | null;
  readonly currency: string;
  readonly note: string;
  readonly lines: readonly PurchaseOrderLine[];
  readonly totals: DocumentTotals;
  readonly history: readonly DocumentEvent<PurchaseOrderStatus>[];
  readonly cancelReason: string | null;
  readonly clientRequestId: string | null;
  readonly version: number;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly submittedAt: Date | null;
  readonly closedAt: Date | null;
}

export interface PurchaseOrderFilter {
  locationId?: string;
  supplierId?: string;
  status?: PurchaseOrderStatus;
  /** Start of the PO number. */
  number?: string;
  /** Order dates, inclusive, YYYY-MM-DD. */
  from?: string;
  to?: string;
}

export type PurchaseOrderContent = Pick<
  PurchaseOrder,
  | 'supplierId'
  | 'supplier'
  | 'locationId'
  | 'orderDate'
  | 'expectedDate'
  | 'currency'
  | 'note'
  | 'lines'
  | 'totals'
>;

export type PurchaseOrderChange = PurchaseOrderContent &
  Pick<PurchaseOrder, 'status' | 'history' | 'cancelReason' | 'submittedAt' | 'closedAt'>;

export abstract class PurchaseOrderRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'createdAt' | 'orderDate'>,
    filter: PurchaseOrderFilter,
  ): Promise<Page<PurchaseOrder>>;
  abstract findById(scope: LocationScope, id: string): Promise<PurchaseOrder | null>;
  abstract findByRequest(
    scope: TenantScope,
    clientRequestId: string,
  ): Promise<PurchaseOrder | null>;
  abstract create(
    scope: TenantScope,
    input: PurchaseOrderContent &
      Pick<PurchaseOrder, 'number' | 'status' | 'history' | 'clientRequestId' | 'createdBy'>,
  ): Promise<PurchaseOrder>;
  /** Null when the order changed since `expectedVersion`. */
  abstract update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    change: PurchaseOrderChange,
  ): Promise<PurchaseOrder | null>;
  abstract countForSupplier(scope: TenantScope, supplierId: string): Promise<number>;
}

// Goods received notes

export interface GoodsReceiptLine extends ProductSnapshot {
  readonly id: string;
  readonly purchaseOrderLineId: string;
  /** As entered, in the packaging level. */
  readonly quantity: number;
  readonly baseQuantity: number;
  readonly batchId: string | null;
  readonly batchNumber: string | null;
  readonly expiryDate: string | null;
  readonly manufacturingDate: string | null;
  /** Actual cost without tax, from the purchase order line. Visible with costs only. */
  readonly cost: BatchCost;
  /** Cost of this line's base quantity, rounded half up, minor units. */
  readonly value: number;
  /** Base units on posted supplier invoices. */
  readonly invoiced: number;
  /** Base units returned to the supplier. */
  readonly returned: number;
}

export interface GoodsReceipt {
  readonly id: string;
  readonly number: string;
  readonly status: 'posted';
  readonly purchaseOrderId: string;
  readonly purchaseOrderNumber: string;
  readonly supplierId: string;
  readonly supplier: SupplierSnapshot;
  readonly locationId: string;
  /** YYYY-MM-DD. */
  readonly receivedDate: string;
  /** The supplier's delivery note or other reference. */
  readonly supplierReference: string;
  readonly note: string;
  readonly currency: string;
  readonly lines: readonly GoodsReceiptLine[];
  readonly totalValue: number;
  readonly clientRequestId: string | null;
  readonly version: number;
  readonly postedBy: string;
  readonly postedAt: Date;
}

export interface GoodsReceiptFilter {
  locationId?: string;
  supplierId?: string;
  purchaseOrderId?: string;
  number?: string;
  from?: string;
  to?: string;
}

export abstract class GoodsReceiptRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'postedAt'>,
    filter: GoodsReceiptFilter,
  ): Promise<Page<GoodsReceipt>>;
  abstract findById(scope: LocationScope, id: string): Promise<GoodsReceipt | null>;
  abstract findByIds(scope: TenantScope, ids: readonly string[]): Promise<GoodsReceipt[]>;
  abstract findByRequest(scope: TenantScope, clientRequestId: string): Promise<GoodsReceipt | null>;
  abstract create(
    scope: TenantScope,
    input: Omit<GoodsReceipt, 'id' | 'version' | 'postedAt' | 'status'>,
  ): Promise<GoodsReceipt>;
  /** Only the invoiced and returned counters change. Null on a version conflict. */
  abstract updateLines(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    lines: readonly GoodsReceiptLine[],
  ): Promise<GoodsReceipt | null>;
}

// Supplier invoices

export const INVOICE_STATUSES = ['draft', 'posted', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_NUMBER = /^[A-Za-z0-9][A-Za-z0-9 ./_#-]{0,59}$/;
export const invoiceKeyOf = (number: string) => number.trim().replace(/\s+/g, ' ').toUpperCase();

export interface InvoiceLine {
  readonly id: string;
  readonly goodsReceiptId: string;
  readonly goodsReceiptNumber: string;
  readonly goodsReceiptLineId: string;
  readonly productId: string;
  readonly sku: string;
  readonly productName: string;
  readonly baseUnitId: string;
  readonly batchNumber: string | null;
  /** Whole base units. */
  readonly quantity: number;
  /** Invoiced amount without tax, minor units. */
  readonly amount: number;
  readonly tax: number;
  /** The received value of the quantity at purchase order cost, for comparison. */
  readonly expectedAmount: number;
}

export interface SupplierInvoice {
  readonly id: string;
  readonly invoiceNumber: string;
  readonly status: InvoiceStatus;
  readonly supplierId: string;
  readonly supplier: SupplierSnapshot;
  readonly purchaseOrderId: string;
  readonly purchaseOrderNumber: string;
  readonly locationId: string;
  readonly goodsReceiptIds: readonly string[];
  readonly invoiceDate: string;
  readonly dueDate: string | null;
  readonly currency: string;
  readonly note: string;
  readonly lines: readonly InvoiceLine[];
  /** Sum of line amounts. */
  readonly subtotal: number;
  /** Document discount, minor units. */
  readonly discount: number;
  readonly tax: number;
  /** Subtotal − discount + tax. */
  readonly total: number;
  /** Payments are outside phase 4: always 0. */
  readonly paidAmount: number;
  readonly history: readonly DocumentEvent<InvoiceStatus>[];
  readonly cancelReason: string | null;
  readonly clientRequestId: string | null;
  readonly version: number;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly postedAt: Date | null;
}

export interface InvoiceFilter {
  locationId?: string;
  supplierId?: string;
  purchaseOrderId?: string;
  status?: InvoiceStatus;
  /** Start of the supplier's invoice number. */
  number?: string;
  from?: string;
  to?: string;
}

export type InvoiceContent = Pick<
  SupplierInvoice,
  | 'invoiceNumber'
  | 'goodsReceiptIds'
  | 'invoiceDate'
  | 'dueDate'
  | 'note'
  | 'lines'
  | 'subtotal'
  | 'discount'
  | 'tax'
  | 'total'
>;

export type InvoiceChange = InvoiceContent &
  Pick<SupplierInvoice, 'status' | 'history' | 'cancelReason' | 'postedAt'>;

export abstract class SupplierInvoiceRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'invoiceDate' | 'createdAt'>,
    filter: InvoiceFilter,
  ): Promise<Page<SupplierInvoice>>;
  abstract findById(scope: LocationScope, id: string): Promise<SupplierInvoice | null>;
  abstract findByRequest(
    scope: TenantScope,
    clientRequestId: string,
  ): Promise<SupplierInvoice | null>;
  /** Throws `INVOICE_NUMBER_TAKEN` for a number the supplier already has (not cancelled). */
  abstract create(
    scope: TenantScope,
    input: InvoiceContent &
      Pick<
        SupplierInvoice,
        | 'status'
        | 'supplierId'
        | 'supplier'
        | 'purchaseOrderId'
        | 'purchaseOrderNumber'
        | 'locationId'
        | 'currency'
        | 'history'
        | 'clientRequestId'
        | 'createdBy'
      >,
  ): Promise<SupplierInvoice>;
  abstract update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    change: InvoiceChange,
  ): Promise<SupplierInvoice | null>;
}

// Purchase returns

export const RETURN_REASONS = [
  'damaged',
  'expired',
  'wrong_item',
  'quality_issue',
  'excess_quantity',
  'other',
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export interface PurchaseReturnLine {
  readonly id: string;
  readonly goodsReceiptLineId: string;
  readonly productId: string;
  readonly sku: string;
  readonly productName: string;
  readonly basePackagingId: string;
  readonly baseUnitId: string;
  readonly batchId: string | null;
  readonly batchNumber: string | null;
  readonly expiryDate: string | null;
  /** Whole base units. */
  readonly quantity: number;
  readonly cost: BatchCost;
  readonly value: number;
}

export interface PurchaseReturn {
  readonly id: string;
  readonly number: string;
  readonly status: 'posted';
  readonly supplierId: string;
  readonly supplier: SupplierSnapshot;
  readonly goodsReceiptId: string;
  readonly goodsReceiptNumber: string;
  readonly purchaseOrderId: string;
  readonly purchaseOrderNumber: string;
  readonly locationId: string;
  readonly returnDate: string;
  readonly reason: ReturnReason;
  readonly note: string;
  readonly currency: string;
  readonly lines: readonly PurchaseReturnLine[];
  readonly totalValue: number;
  readonly clientRequestId: string | null;
  readonly postedBy: string;
  readonly postedAt: Date;
}

export interface ReturnFilter {
  locationId?: string;
  supplierId?: string;
  goodsReceiptId?: string;
  reason?: ReturnReason;
  number?: string;
  from?: string;
  to?: string;
}

export abstract class PurchaseReturnRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'postedAt'>,
    filter: ReturnFilter,
  ): Promise<Page<PurchaseReturn>>;
  abstract findById(scope: LocationScope, id: string): Promise<PurchaseReturn | null>;
  abstract findByRequest(
    scope: TenantScope,
    clientRequestId: string,
  ): Promise<PurchaseReturn | null>;
  abstract create(
    scope: TenantScope,
    input: Omit<PurchaseReturn, 'id' | 'postedAt' | 'status'>,
  ): Promise<PurchaseReturn>;
}
