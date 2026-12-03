import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { BatchCost } from '../../inventory/domain/batch';

/**
 * Phase 5: customers, sales at the point of sale, payments, sales returns and cancellation.
 * Amounts are integers in minor units of the company currency. Sale lines keep the packaging
 * level they were sold in; returns count whole base units. Stock changes only through the
 * InventoryLedger.
 */

// Customers

export type CustomerStatus = 'active' | 'inactive';
export const CUSTOMER_CODE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
export const CUSTOMER_TEXT = {
  name: 150,
  phone: 40,
  email: 150,
  address: 300,
  city: 100,
  taxNumber: 50,
  notes: 1000,
} as const;

export interface CustomerDetails {
  readonly name: string;
  readonly phone: string;
  readonly email: string;
  readonly address: string;
  readonly city: string;
  readonly taxNumber: string;
  readonly notes: string;
}

export interface Customer extends CustomerDetails {
  readonly id: string;
  /** Unique in the company, upper case. Never changes. */
  readonly code: string;
  readonly status: CustomerStatus;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CustomerFilter {
  /** Part of the name, code or phone. */
  q?: string;
  status?: CustomerStatus;
}

export type CustomerSort = 'name' | 'code' | 'createdAt';

export abstract class CustomerRepository {
  abstract page(
    scope: TenantScope,
    query: PageQuery<CustomerSort>,
    filter: CustomerFilter,
  ): Promise<Page<Customer>>;
  abstract findById(scope: TenantScope, id: string): Promise<Customer | null>;
  /** Throws `CUSTOMER_CODE_TAKEN` when the code exists in the company. */
  abstract create(
    scope: TenantScope,
    input: CustomerDetails & { code: string; status: CustomerStatus },
  ): Promise<Customer>;
  /** Null when the customer changed since `expectedVersion`. */
  abstract update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    change: Partial<CustomerDetails> & { status?: CustomerStatus },
  ): Promise<Customer | null>;
  /** Writes the customer, so that a sale and a deactivation never both commit. */
  abstract touch(scope: TenantScope, id: string): Promise<boolean>;
}

/** What a sale keeps of its customer. Null on a sale means a walk-in customer. */
export interface CustomerSnapshot {
  readonly code: string;
  readonly name: string;
  readonly phone: string;
  readonly email: string;
  readonly taxNumber: string;
}

export interface LocationSnapshot {
  readonly code: string;
  readonly name: string;
  readonly phone: string;
  readonly address: string;
  readonly city: string;
}

// Payments

export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'paid'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/**
 * A payment recorded by hand. Card and bank transfer are only labels: nothing is charged or
 * checked electronically. A negative `kind: refund` gives money back.
 */
export interface Payment {
  readonly id: string;
  readonly kind: 'payment' | 'refund';
  readonly method: PaymentMethod;
  /** Always positive, minor units. */
  readonly amount: number;
  readonly reference: string;
  /** The sales return a refund belongs to, or null (payments, refunds on cancellation). */
  readonly saleReturnId: string | null;
  readonly recordedBy: string;
  readonly recordedAt: Date;
}

// Sales

export const SALE_STATUSES = ['completed', 'cancelled'] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export interface SaleLine {
  readonly id: string;
  readonly productId: string;
  readonly sku: string;
  readonly productName: string;
  /** The barcode of the sold level at the time of sale. */
  readonly barcode: string | null;
  readonly packagingId: string;
  readonly unitId: string;
  readonly factor: number;
  readonly basePackagingId: string;
  readonly baseUnitId: string;
  readonly tracksBatches: boolean;
  /** As sold, in the packaging level. */
  readonly quantity: number;
  /** Whole base units. */
  readonly baseQuantity: number;
  /** Catalog price of one packaging level at the time of sale. */
  readonly unitPrice: number;
  /** Quantity × unit price. */
  readonly gross: number;
  /** Discount given on this line. */
  readonly lineDiscount: number;
  /** This line's share of the sale discount. */
  readonly saleDiscount: number;
  readonly taxClassId: string | null;
  /** Basis points. */
  readonly taxRate: number;
  readonly tax: number;
  /** What the customer pays for the line. */
  readonly total: number;
  readonly batchId: string | null;
  readonly batchNumber: string | null;
  readonly expiryDate: string | null;
  /** Batch cost at the time of sale; internal, never on a receipt. */
  readonly cost: BatchCost | null;
  /** Base units returned so far. */
  readonly returned: number;
  /** Part of `total` already credited by returns. */
  readonly returnedValue: number;
}

export interface SaleTotals {
  /** Sum of line gross amounts (with tax when prices include tax). */
  readonly subtotal: number;
  /** Line discounts plus the sale discount. */
  readonly discount: number;
  readonly tax: number;
  readonly total: number;
}

export interface SaleEvent {
  readonly status: SaleStatus;
  readonly by: string;
  readonly at: Date;
}

export interface Sale extends SaleTotals {
  readonly id: string;
  readonly number: string;
  readonly status: SaleStatus;
  readonly locationId: string;
  readonly location: LocationSnapshot;
  readonly customerId: string | null;
  readonly customer: CustomerSnapshot | null;
  /** YYYY-MM-DD in the company's time zone. */
  readonly saleDate: string;
  readonly currency: string;
  readonly pricesIncludeTax: boolean;
  readonly taxRounding: 'line' | 'document';
  readonly lines: readonly SaleLine[];
  /** The sale discount as entered, also contained in `discount`. */
  readonly saleDiscount: number;
  /** Value of the goods taken back by sales returns. */
  readonly returnedAmount: number;
  /** Payments minus refunds. */
  readonly paidAmount: number;
  readonly paymentStatus: PaymentStatus;
  readonly payments: readonly Payment[];
  readonly note: string;
  readonly history: readonly SaleEvent[];
  readonly cancelReason: string | null;
  readonly clientRequestId: string | null;
  readonly version: number;
  readonly createdBy: string;
  readonly postedBy: string;
  readonly postedAt: Date;
}

/** What is still owed: total less returned goods less what was paid. Never negative. */
export const balanceOf = (
  sale: Pick<Sale, 'total' | 'returnedAmount' | 'paidAmount' | 'status'>,
) =>
  sale.status === 'cancelled' ? 0 : Math.max(0, sale.total - sale.returnedAmount - sale.paidAmount);

export function paymentStatusOf(
  sale: Pick<Sale, 'total' | 'returnedAmount' | 'paidAmount' | 'status'>,
): PaymentStatus {
  if (balanceOf(sale) === 0) return 'paid';
  return sale.paidAmount > 0 ? 'partially_paid' : 'unpaid';
}

export interface SaleFilter {
  locationId?: string;
  customerId?: string;
  /** User who posted the sale. */
  cashierId?: string;
  status?: SaleStatus;
  paymentStatus?: PaymentStatus;
  /** Start of the sale number. */
  number?: string;
  /** Part of the customer's name or phone. */
  customer?: string;
  /** Sale dates, inclusive, YYYY-MM-DD. */
  from?: string;
  to?: string;
}

export type SaleChange = Pick<
  Sale,
  | 'status'
  | 'lines'
  | 'returnedAmount'
  | 'paidAmount'
  | 'paymentStatus'
  | 'payments'
  | 'history'
  | 'cancelReason'
>;

export interface SalesSummary {
  readonly sales: number;
  readonly cancelled: number;
  readonly subtotal: number;
  readonly discount: number;
  readonly tax: number;
  readonly total: number;
  readonly returned: number;
  /** Total less returns. */
  readonly net: number;
  readonly paid: number;
  readonly outstanding: number;
  readonly days: readonly { date: string; sales: number; total: number; returned: number }[];
  readonly payments: readonly { method: PaymentMethod; payments: number; refunds: number }[];
}

export abstract class SaleRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'postedAt' | 'saleDate' | 'total'>,
    filter: SaleFilter,
  ): Promise<Page<Sale>>;
  abstract findById(scope: LocationScope, id: string): Promise<Sale | null>;
  abstract findByRequest(scope: TenantScope, clientRequestId: string): Promise<Sale | null>;
  abstract create(
    scope: TenantScope,
    input: Omit<Sale, 'id' | 'version' | 'postedAt'>,
  ): Promise<Sale>;
  /** Null when the sale changed since `expectedVersion`. */
  abstract update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    change: SaleChange,
  ): Promise<Sale | null>;
  /** Sums of completed and cancelled sales at the permitted locations. */
  abstract summary(scope: LocationScope, filter: SaleFilter): Promise<SalesSummary>;
}

// Sales returns

export const SALE_RETURN_REASONS = [
  'customer_request',
  'damaged',
  'expired',
  'wrong_item',
  'adverse_reaction',
  'other',
] as const;
export type SaleReturnReason = (typeof SALE_RETURN_REASONS)[number];

/** Resellable goods go back to available stock; damaged goods to the damaged bucket only. */
export const RETURN_CONDITIONS = ['resellable', 'damaged'] as const;
export type ReturnCondition = (typeof RETURN_CONDITIONS)[number];

export interface SaleReturnLine {
  readonly id: string;
  readonly saleLineId: string;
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
  readonly condition: ReturnCondition;
  /** Credited part of the sale line's total. */
  readonly value: number;
  readonly cost: BatchCost | null;
}

export interface SaleReturn {
  readonly id: string;
  readonly number: string;
  readonly status: 'posted';
  readonly saleId: string;
  readonly saleNumber: string;
  readonly locationId: string;
  readonly customerId: string | null;
  readonly customer: CustomerSnapshot | null;
  readonly returnDate: string;
  readonly reason: SaleReturnReason;
  readonly note: string;
  readonly currency: string;
  readonly lines: readonly SaleReturnLine[];
  /** Value of the returned goods. */
  readonly totalValue: number;
  /** Money given back, never more than the eligible part of the value. */
  readonly refundAmount: number;
  readonly refundMethod: PaymentMethod | null;
  readonly refundReference: string;
  readonly clientRequestId: string | null;
  readonly postedBy: string;
  readonly postedAt: Date;
}

export interface SaleReturnFilter {
  locationId?: string;
  saleId?: string;
  customerId?: string;
  reason?: SaleReturnReason;
  number?: string;
  from?: string;
  to?: string;
}

export abstract class SaleReturnRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'postedAt'>,
    filter: SaleReturnFilter,
  ): Promise<Page<SaleReturn>>;
  abstract findById(scope: LocationScope, id: string): Promise<SaleReturn | null>;
  abstract findByRequest(scope: TenantScope, clientRequestId: string): Promise<SaleReturn | null>;
  abstract create(
    scope: TenantScope,
    input: Omit<SaleReturn, 'id' | 'postedAt' | 'status'>,
  ): Promise<SaleReturn>;
}
