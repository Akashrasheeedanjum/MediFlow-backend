import { DomainError } from '../../../core/contracts/domain-error';
import { MAX_AMOUNT, type Product } from '../../catalog/domain/product';
import { BATCH_NUMBER, isCalendarDate, type BatchCost } from '../../inventory/domain/batch';
import { divideRounded, MAX_RATE } from '../../settings/domain/tax';
import {
  MAX_PAYMENT_TERMS_DAYS,
  remainingOf,
  SUPPLIER_CODE,
  SUPPLIER_TEXT,
  type DocumentTotals,
  type GoodsReceipt,
  type GoodsReceiptLine,
  type LineAmounts,
  type PurchaseOrder,
  type SupplierDetails,
} from './procurement';

export interface Issue {
  readonly line: number;
  readonly code: string;
}

export const linesInvalid = (code: string, issues: readonly Issue[]) =>
  new DomainError('validation', code, 'Some lines are invalid', issues);

/** Every amount of a document stays within this, so sums stay exact safe integers. */
export const MAX_DOCUMENT_AMOUNT = MAX_AMOUNT;

const isAmount = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= MAX_DOCUMENT_AMOUNT;

/**
 * Exact integer arithmetic: gross = quantity × unit cost, net = gross − discount, tax on net
 * rounded half away from zero, total = net + tax. Null when an amount leaves the allowed range.
 */
export function lineAmounts(
  quantity: number,
  unitCost: number,
  discount: number,
  taxRate: number,
): LineAmounts | null {
  if (!isAmount(unitCost) || !isAmount(discount)) return null;
  if (!Number.isInteger(taxRate) || taxRate < 0 || taxRate > MAX_RATE) return null;
  const gross = quantity * unitCost;
  if (!isAmount(gross) || discount > gross) return null;
  const net = gross - discount;
  // net ≤ 10^12 and rate ≤ 10^4 keep the product below 2^53.
  const tax = divideRounded(net * taxRate, MAX_RATE);
  const total = net + tax;
  if (!isAmount(total)) return null;
  return { gross, discount, net, tax, total };
}

export function sumTotals(lines: readonly LineAmounts[]): DocumentTotals | null {
  const totals = lines.reduce(
    (sum, line) => ({
      subtotal: sum.subtotal + line.gross,
      discount: sum.discount + line.discount,
      tax: sum.tax + line.tax,
      total: sum.total + line.total,
    }),
    { subtotal: 0, discount: 0, tax: 0, total: 0 },
  );
  return Object.values(totals).every(isAmount) ? totals : null;
}

/** The cost of `quantity` base units at an exact batch cost, rounded half up. */
export const valueOf = (cost: BatchCost, quantity: number): number =>
  divideRounded(cost.amount * quantity, cost.perQuantity);

// Suppliers

export function normalizeSupplierCode(code: string): string | null {
  const value = code.trim().toUpperCase();
  return SUPPLIER_CODE.test(value) ? value : null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trimmed details, or the fields that are wrong. */
export function cleanSupplier(
  input: SupplierDetails,
): { ok: true; value: SupplierDetails } | { ok: false; fields: { field: string; code: string }[] } {
  const trim = (text: string) => text.trim().replace(/\s+/g, ' ');
  const value: SupplierDetails = {
    name: trim(input.name),
    contactPerson: trim(input.contactPerson),
    phone: trim(input.phone),
    email: input.email.trim().toLowerCase(),
    address: input.address.trim(),
    city: trim(input.city),
    taxNumber: trim(input.taxNumber),
    paymentTermsDays: input.paymentTermsDays,
    notes: input.notes.trim(),
  };
  const fields: { field: string; code: string }[] = [];
  if (!value.name) fields.push({ field: 'name', code: 'REQUIRED' });
  for (const [field, max] of Object.entries(SUPPLIER_TEXT)) {
    if ((value[field as keyof typeof SUPPLIER_TEXT] ?? '').length > max) {
      fields.push({ field, code: 'TOO_LONG' });
    }
  }
  if (value.email && !EMAIL.test(value.email)) fields.push({ field: 'email', code: 'INVALID' });
  if (
    !Number.isInteger(value.paymentTermsDays) ||
    value.paymentTermsDays < 0 ||
    value.paymentTermsDays > MAX_PAYMENT_TERMS_DAYS
  ) {
    fields.push({ field: 'paymentTermsDays', code: 'INVALID' });
  }
  return fields.length > 0 ? { ok: false, fields } : { ok: true, value };
}

// Purchase order lines

export interface PurchaseOrderLineInput {
  readonly productId: string;
  readonly packagingId: string;
  /** Whole number of the packaging level. */
  readonly quantity: number;
  /** Cost of one packaging level, minor units. */
  readonly unitCost: number;
  readonly discount: number;
  /** Basis points. */
  readonly taxRate: number;
}

/** Every reason a line cannot be ordered, so that all can be shown at once. */
export function checkOrderLines(
  lines: readonly PurchaseOrderLineInput[],
  products: ReadonlyMap<string, Product | null>,
): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  lines.forEach((line, index) => {
    const at = (code: string) => issues.push({ line: index, code });
    const product = products.get(line.productId);
    if (!product) return at('PRODUCT_NOT_FOUND');
    if (product.status !== 'active') at('PRODUCT_NOT_ACTIVE');
    const level = product.packaging.find((p) => p.id === line.packagingId);
    if (!level) at('PACKAGING_NOT_FOUND');
    else if (level.status !== 'active') at('PACKAGING_INACTIVE');
    else if (!level.purchasable) at('PACKAGING_NOT_PURCHASABLE');
    if (!product.packaging.some((p) => p.factor === 1)) at('PACKAGING_NOT_FOUND');
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) at('QUANTITY_INVALID');
    else if (level && !Number.isSafeInteger(line.quantity * level.factor)) at('QUANTITY_INVALID');
    else if (!lineAmounts(line.quantity, line.unitCost, line.discount, line.taxRate)) {
      at('AMOUNT_INVALID');
    }
    const key = `${line.productId}:${line.packagingId}`;
    if (seen.has(key)) at('DUPLICATE_LINE');
    seen.add(key);
  });
  return issues;
}

export function checkDates(orderDate: string, expectedDate: string | null): string | null {
  if (!isCalendarDate(orderDate)) return 'ORDER_DATE_INVALID';
  if (expectedDate !== null && !isCalendarDate(expectedDate)) return 'EXPECTED_DATE_INVALID';
  if (expectedDate !== null && expectedDate < orderDate) return 'EXPECTED_BEFORE_ORDER';
  return null;
}

// Goods receipts

export interface ReceiptLineInput {
  readonly purchaseOrderLineId: string;
  /** Default: the level the line was ordered in. Otherwise the product's base level. */
  readonly packagingId?: string | null;
  /** Whole number of that level. */
  readonly quantity: number;
  readonly batchNumber?: string | null;
  readonly expiryDate?: string | null;
  readonly manufacturingDate?: string | null;
}

export interface ResolvedReceiptLine {
  readonly input: ReceiptLineInput;
  readonly orderLine: PurchaseOrder['lines'][number];
  readonly packagingId: string;
  readonly unitId: string;
  readonly factor: number;
  readonly baseQuantity: number;
}

/**
 * Receipt lines against the order: known lines, whole quantities, together never more than what
 * is still to come on each order line, batch details exactly when the product tracks batches, and
 * no expired batch. `today` is in the company's time zone.
 */
export function checkReceiptLines(
  order: PurchaseOrder,
  lines: readonly ReceiptLineInput[],
  tracksBatches: ReadonlyMap<string, boolean>,
  today: string,
): { issues: Issue[]; resolved: ResolvedReceiptLine[] } {
  const issues: Issue[] = [];
  const resolved: ResolvedReceiptLine[] = [];
  const taken = new Map<string, number>();
  const batchesSeen = new Set<string>();
  lines.forEach((input, index) => {
    const at = (code: string) => issues.push({ line: index, code });
    const orderLine = order.lines.find((l) => l.id === input.purchaseOrderLineId);
    if (!orderLine) return at('LINE_NOT_FOUND');
    const packagingId = input.packagingId ?? orderLine.packagingId;
    const level =
      packagingId === orderLine.packagingId
        ? { unitId: orderLine.unitId, factor: orderLine.factor }
        : packagingId === orderLine.basePackagingId
          ? { unitId: orderLine.baseUnitId, factor: 1 }
          : null;
    if (!level) return at('PACKAGING_NOT_ON_ORDER');
    if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) return at('QUANTITY_INVALID');
    const baseQuantity = input.quantity * level.factor;
    if (!Number.isSafeInteger(baseQuantity)) return at('QUANTITY_INVALID');
    const sum = (taken.get(orderLine.id) ?? 0) + baseQuantity;
    taken.set(orderLine.id, sum);
    if (sum > remainingOf(orderLine)) at('OVER_RECEIPT');
    const batched = tracksBatches.get(orderLine.productId) ?? orderLine.tracksBatches;
    if (batched) {
      const number = input.batchNumber?.trim() ?? '';
      if (!number || !BATCH_NUMBER.test(number)) at('BATCH_NUMBER_REQUIRED');
      const expiry = input.expiryDate ?? '';
      if (!expiry || !isCalendarDate(expiry)) at('EXPIRY_REQUIRED');
      else if (expiry < today) at('BATCH_EXPIRED');
      const made = input.manufacturingDate;
      if (made && !isCalendarDate(made)) at('MANUFACTURING_DATE_INVALID');
      else if (made && expiry && made > expiry) at('MANUFACTURING_AFTER_EXPIRY');
      else if (made && made > today) at('MANUFACTURING_IN_FUTURE');
      const key = `${orderLine.id}:${number.replace(/\s+/g, ' ').toUpperCase()}`;
      if (number && batchesSeen.has(key)) at('DUPLICATE_LINE');
      batchesSeen.add(key);
    } else if (input.batchNumber || input.expiryDate || input.manufacturingDate) {
      at('BATCH_NOT_TRACKED');
    }
    resolved.push({ input, orderLine, packagingId, ...level, baseQuantity });
  });
  if (lines.length === 0) issues.push({ line: -1, code: 'NOTHING_RECEIVED' });
  return { issues, resolved };
}

// Supplier invoices

export interface InvoiceLineInput {
  readonly goodsReceiptId: string;
  readonly goodsReceiptLineId: string;
  /** Whole base units. */
  readonly quantity: number;
  /** Without tax, minor units. Missing: the received value at order cost. */
  readonly amount?: number | null;
  readonly tax?: number | null;
}

/** Received, not returned, not on another posted invoice. */
export const invoiceableOf = (line: GoodsReceiptLine): number =>
  line.baseQuantity - line.returned - line.invoiced;

/** Returnable: received and not returned yet. */
export const returnableOf = (line: GoodsReceiptLine): number => line.baseQuantity - line.returned;

export function checkInvoiceLines(
  lines: readonly InvoiceLineInput[],
  receipts: ReadonlyMap<string, GoodsReceipt>,
  purchaseOrderId: string,
): Issue[] {
  const issues: Issue[] = [];
  const taken = new Map<string, number>();
  if (lines.length === 0) issues.push({ line: -1, code: 'NOTHING_INVOICED' });
  lines.forEach((input, index) => {
    const at = (code: string) => issues.push({ line: index, code });
    const receipt = receipts.get(input.goodsReceiptId);
    if (!receipt || receipt.purchaseOrderId !== purchaseOrderId) return at('RECEIPT_NOT_FOUND');
    const line = receipt.lines.find((l) => l.id === input.goodsReceiptLineId);
    if (!line) return at('LINE_NOT_FOUND');
    if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) return at('QUANTITY_INVALID');
    const sum = (taken.get(line.id) ?? 0) + input.quantity;
    taken.set(line.id, sum);
    if (sum > invoiceableOf(line)) at('OVER_INVOICED');
    if (input.amount != null && !isAmount(input.amount)) at('AMOUNT_INVALID');
    if (input.tax != null && !isAmount(input.tax)) at('AMOUNT_INVALID');
  });
  return issues;
}

// Purchase returns

export interface ReturnLineInput {
  readonly goodsReceiptLineId: string;
  /** Whole base units. */
  readonly quantity: number;
}

export function checkReturnLines(
  receipt: GoodsReceipt,
  lines: readonly ReturnLineInput[],
): Issue[] {
  const issues: Issue[] = [];
  const taken = new Map<string, number>();
  if (lines.length === 0) issues.push({ line: -1, code: 'NOTHING_RETURNED' });
  lines.forEach((input, index) => {
    const at = (code: string) => issues.push({ line: index, code });
    const line = receipt.lines.find((l) => l.id === input.goodsReceiptLineId);
    if (!line) return at('LINE_NOT_FOUND');
    if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) return at('QUANTITY_INVALID');
    const sum = (taken.get(line.id) ?? 0) + input.quantity;
    taken.set(line.id, sum);
    if (sum > returnableOf(line)) at('OVER_RETURN');
  });
  return issues;
}
