import { Injectable } from '@nestjs/common';
import { conflict, forbidden, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { covers, locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { maySeeCosts } from '../../catalog/application/product.service';
import { isCalendarDate } from '../../inventory/domain/batch';
import { MAX_DOCUMENT_LINES } from '../../inventory/domain/stock';
import {
  GoodsReceiptRepository,
  INVOICE_NUMBER,
  PurchaseOrderRepository,
  SupplierInvoiceRepository,
  SupplierRepository,
  type GoodsReceipt,
  type InvoiceChange,
  type InvoiceContent,
  type InvoiceFilter,
  type InvoiceLine,
  type InvoiceStatus,
  type PurchaseOrder,
  type SupplierInvoice,
} from '../domain/procurement';
import {
  checkInvoiceLines,
  invoiceableOf,
  linesInvalid,
  MAX_DOCUMENT_AMOUNT,
  valueOf,
  type InvoiceLineInput,
} from '../domain/rules';
import { costsForbidden } from './purchase-order.service';

export interface InvoiceInput {
  readonly invoiceNumber: string;
  readonly invoiceDate: string;
  /** Null: the invoice date plus the supplier's payment terms. */
  readonly dueDate: string | null;
  /** Document discount, minor units. */
  readonly discount: number;
  readonly note: string;
  readonly lines: readonly InvoiceLineInput[];
}

const INVALID = 'INVOICE_INVALID';
const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;
const versionConflict = () =>
  conflict('VERSION_CONFLICT', 'The invoice was changed meanwhile. Reload it and try again');
const closed = (code: string) =>
  conflict(code, 'This action is not possible in the invoice’s current status');

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/**
 * Supplier invoices recorded against received goods (phase 4). A draft is checked but reserves
 * nothing; posting checks again that no line takes more than was received, minus returns and
 * other posted invoices, and counts its quantities on the GRN lines in the same transaction.
 * Cancelling a posted invoice gives them back. No accounting entries and no payments: the paid
 * amount stays 0 until a payment module exists.
 */
@Injectable()
export class SupplierInvoiceService {
  constructor(
    private readonly invoices: SupplierInvoiceRepository,
    private readonly orders: PurchaseOrderRepository,
    private readonly receipts: GoodsReceiptRepository,
    private readonly suppliers: SupplierRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    access: TenantAccess,
    query: PageQuery<'invoiceDate' | 'createdAt'>,
    filter: InvoiceFilter,
  ): Promise<Page<SupplierInvoice>> {
    return this.invoices.page(
      locationScopeFor(access, PERMISSION.supplierInvoicesRead),
      query,
      filter,
    );
  }

  async get(access: TenantAccess, id: string): Promise<SupplierInvoice> {
    const invoice = await this.invoices.findById(
      locationScopeFor(access, PERMISSION.supplierInvoicesRead),
      id,
    );
    if (!invoice) throw notFound('Supplier invoice');
    return invoice;
  }

  async create(
    actor: TenantActor,
    input: InvoiceInput & { purchaseOrderId: string; clientRequestId: string | null },
  ): Promise<SupplierInvoice> {
    precheck(actor, input);
    try {
      return await this.transactions.run(async () => {
        const scope = actor.tenant.scope;
        if (input.clientRequestId) {
          const first = await this.invoices.findByRequest(scope, input.clientRequestId);
          if (first) return first;
        }
        const order = await this.orderFor(actor, input.purchaseOrderId);
        const content = await this.build(actor, order, input);
        const invoice = await this.invoices.create(scope, {
          ...content,
          status: 'draft',
          supplierId: order.supplierId,
          supplier: order.supplier,
          purchaseOrderId: order.id,
          purchaseOrderNumber: order.number,
          locationId: order.locationId,
          currency: order.currency,
          history: [{ status: 'draft', by: actor.userId, at: new Date() }],
          clientRequestId: input.clientRequestId,
          createdBy: actor.userId,
        });
        await this.record(actor, 'supplier-invoice.created', invoice);
        return invoice;
      });
    } catch (error) {
      if (input.clientRequestId && isDuplicate(error)) {
        const first = await this.invoices.findByRequest(actor.tenant.scope, input.clientRequestId);
        if (first) return first;
      }
      throw error;
    }
  }

  /** Drafts only. */
  async update(
    actor: TenantActor,
    id: string,
    expectedVersion: number,
    input: InvoiceInput,
  ): Promise<SupplierInvoice> {
    precheck(actor, input);
    return this.transactions.run(async () => {
      const invoice = await this.load(actor, id);
      if (invoice.status !== 'draft') throw closed('INVOICE_NOT_DRAFT');
      if (invoice.version !== expectedVersion) throw versionConflict();
      const order = await this.orderFor(actor, invoice.purchaseOrderId);
      const content = await this.build(actor, order, input);
      const updated = await this.change(actor, invoice, 'draft', content);
      await this.record(actor, 'supplier-invoice.updated', updated);
      return updated;
    });
  }

  /** Draft to posted. Repeating it on a posted invoice changes nothing. */
  async post(actor: TenantActor, id: string): Promise<SupplierInvoice> {
    if (!maySeeCosts(actor.tenant)) throw costsForbidden();
    return this.transactions.run(async () => {
      const invoice = await this.load(actor, id);
      if (invoice.status === 'posted') return invoice;
      if (invoice.status === 'cancelled') throw closed('INVOICE_CANCELLED');
      const receipts = await this.receiptsOf(
        actor,
        invoice.lines.map((l) => l.goodsReceiptId),
      );
      const issues = checkInvoiceLines(invoice.lines, receipts, invoice.purchaseOrderId);
      if (issues.length > 0) throw linesInvalid(INVALID, issues);
      await this.count(actor, invoice, receipts, 1);
      const updated = await this.change(actor, invoice, 'posted', { postedAt: new Date() });
      await this.record(actor, 'supplier-invoice.posted', updated);
      return updated;
    });
  }

  /** A posted invoice gives its quantities back to the GRN lines. Repeating it changes nothing. */
  async cancel(actor: TenantActor, id: string, reason: string): Promise<SupplierInvoice> {
    return this.transactions.run(async () => {
      const invoice = await this.load(actor, id);
      if (invoice.status === 'cancelled') return invoice;
      if (invoice.status === 'posted') {
        const receipts = await this.receiptsOf(
          actor,
          invoice.lines.map((l) => l.goodsReceiptId),
        );
        await this.count(actor, invoice, receipts, -1);
      }
      const updated = await this.change(actor, invoice, 'cancelled', {
        cancelReason: reason.trim() || null,
      });
      await this.record(actor, 'supplier-invoice.cancelled', updated);
      return updated;
    });
  }

  private async build(
    actor: TenantActor,
    order: PurchaseOrder,
    input: InvoiceInput,
  ): Promise<InvoiceContent> {
    const receipts = await this.receiptsOf(
      actor,
      input.lines.map((l) => l.goodsReceiptId),
    );
    const issues = checkInvoiceLines(input.lines, receipts, order.id);
    if (issues.length > 0) throw linesInvalid(INVALID, issues);
    const lines: InvoiceLine[] = input.lines.map((entry) => {
      const receipt = receipts.get(entry.goodsReceiptId)!;
      const line = receipt.lines.find((l) => l.id === entry.goodsReceiptLineId)!;
      const expectedAmount = valueOf(line.cost, entry.quantity);
      return {
        id: '',
        goodsReceiptId: receipt.id,
        goodsReceiptNumber: receipt.number,
        goodsReceiptLineId: line.id,
        productId: line.productId,
        sku: line.sku,
        productName: line.productName,
        baseUnitId: line.baseUnitId,
        batchNumber: line.batchNumber,
        quantity: entry.quantity,
        amount: entry.amount ?? expectedAmount,
        tax: entry.tax ?? 0,
        expectedAmount,
      };
    });
    const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
    const tax = lines.reduce((sum, l) => sum + l.tax, 0);
    if (!Number.isSafeInteger(input.discount) || input.discount < 0 || input.discount > subtotal) {
      throw linesInvalid(INVALID, [{ line: -1, code: 'DISCOUNT_INVALID' }]);
    }
    const total = subtotal - input.discount + tax;
    if (subtotal > MAX_DOCUMENT_AMOUNT || total > MAX_DOCUMENT_AMOUNT) {
      throw linesInvalid(INVALID, [{ line: -1, code: 'AMOUNT_INVALID' }]);
    }
    let dueDate = input.dueDate;
    if (dueDate === null) {
      const supplier = await this.suppliers.findById(actor.tenant.scope, order.supplierId);
      dueDate = addDays(input.invoiceDate, supplier?.paymentTermsDays ?? 0);
    }
    return {
      invoiceNumber: input.invoiceNumber.trim(),
      goodsReceiptIds: [...new Set(lines.map((l) => l.goodsReceiptId))],
      invoiceDate: input.invoiceDate,
      dueDate,
      note: input.note.trim(),
      lines,
      subtotal,
      discount: input.discount,
      tax,
      total,
    };
  }

  /** Adds (1) or removes (−1) the invoice's quantities on its GRN lines, in a fixed order. */
  private async count(
    actor: TenantActor,
    invoice: SupplierInvoice,
    receipts: ReadonlyMap<string, GoodsReceipt>,
    sign: 1 | -1,
  ) {
    for (const id of [...receipts.keys()].sort()) {
      const receipt = receipts.get(id)!;
      const lines = receipt.lines.map((line) => {
        const quantity = invoice.lines
          .filter((l) => l.goodsReceiptLineId === line.id)
          .reduce((sum, l) => sum + l.quantity, 0);
        return { ...line, invoiced: Math.max(0, line.invoiced + sign * quantity) };
      });
      if (sign === 1 && lines.some((l) => invoiceableOf(l) < 0)) {
        throw linesInvalid(INVALID, [{ line: -1, code: 'OVER_INVOICED' }]);
      }
      const updated = await this.receipts.updateLines(
        actor.tenant.scope,
        receipt.id,
        receipt.version,
        lines,
      );
      if (!updated) throw conflict('VERSION_CONFLICT', 'A goods received note changed meanwhile');
    }
  }

  private async receiptsOf(actor: TenantActor, ids: readonly string[]) {
    const found = await this.receipts.findByIds(actor.tenant.scope, [...new Set(ids)]);
    return new Map(found.map((r) => [r.id, r]));
  }

  /** The order, where the actor manages invoices at its location. */
  private async orderFor(actor: TenantActor, id: string): Promise<PurchaseOrder> {
    const order = await this.orders.findById(
      locationScopeFor(actor.tenant, PERMISSION.supplierInvoicesManage),
      id,
    );
    if (!order) throw notFound('Purchase order');
    return order;
  }

  private async load(actor: TenantActor, id: string): Promise<SupplierInvoice> {
    const manage = locationScopeFor(actor.tenant, PERMISSION.supplierInvoicesManage);
    const invoice =
      (await this.invoices.findById(
        locationScopeFor(actor.tenant, PERMISSION.supplierInvoicesRead),
        id,
      )) ?? (await this.invoices.findById(manage, id));
    if (!invoice) throw notFound('Supplier invoice');
    if (!covers(manage, [invoice.locationId])) {
      throw forbidden('INVOICE_FORBIDDEN', 'This needs the permission supplier-invoices.manage');
    }
    return invoice;
  }

  private async change(
    actor: TenantActor,
    invoice: SupplierInvoice,
    status: InvoiceStatus,
    change: Partial<InvoiceChange>,
  ): Promise<SupplierInvoice> {
    const updated = await this.invoices.update(actor.tenant.scope, invoice.id, invoice.version, {
      invoiceNumber: invoice.invoiceNumber,
      goodsReceiptIds: invoice.goodsReceiptIds,
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate,
      note: invoice.note,
      lines: invoice.lines,
      subtotal: invoice.subtotal,
      discount: invoice.discount,
      tax: invoice.tax,
      total: invoice.total,
      status,
      history:
        status === invoice.status
          ? invoice.history
          : [...invoice.history, { status, by: actor.userId, at: new Date() }],
      cancelReason: invoice.cancelReason,
      postedAt: invoice.postedAt,
      ...change,
    });
    if (!updated) throw versionConflict();
    return updated;
  }

  private async record(actor: TenantActor, action: string, invoice: SupplierInvoice) {
    const entry = auditEntry(actor, action, 'supplier-invoice', invoice.id, {
      invoiceNumber: invoice.invoiceNumber,
      supplierId: invoice.supplierId,
      purchaseOrderId: invoice.purchaseOrderId,
      status: invoice.status,
    });
    await this.audit.recordTenant(actor.tenant.scope, entry);
  }
}

function precheck(actor: TenantActor, input: InvoiceInput) {
  if (!maySeeCosts(actor.tenant)) throw costsForbidden();
  const at = (code: string) => linesInvalid(INVALID, [{ line: -1, code }]);
  if (input.lines.length < 1 || input.lines.length > MAX_DOCUMENT_LINES) throw at('LINE_COUNT');
  if (!INVOICE_NUMBER.test(input.invoiceNumber.trim())) throw at('INVOICE_NUMBER_INVALID');
  if (!isCalendarDate(input.invoiceDate)) throw at('INVOICE_DATE_INVALID');
  if (input.dueDate !== null) {
    if (!isCalendarDate(input.dueDate)) throw at('DUE_DATE_INVALID');
    if (input.dueDate < input.invoiceDate) throw at('DUE_BEFORE_INVOICE');
  }
}
