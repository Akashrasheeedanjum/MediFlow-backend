import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { InventoryLedger } from '../../inventory/application/inventory-ledger';
import { isCalendarDate } from '../../inventory/domain/batch';
import { MAX_DOCUMENT_LINES } from '../../inventory/domain/stock';
import { todayIn } from '../../inventory/domain/stock-status';
import { LocationRepository } from '../../organization/domain/location';
import { DocumentNumberService } from '../../settings/application/document-number.service';
import { SettingsService } from '../../settings/application/settings.service';
import { isAmount, returnValueOf } from '../domain/pricing';
import {
  PAYMENT_METHODS,
  paymentStatusOf,
  RETURN_CONDITIONS,
  SALE_RETURN_REASONS,
  SaleRepository,
  SaleReturnRepository,
  type Payment,
  type PaymentMethod,
  type ReturnCondition,
  type Sale,
  type SaleLine,
  type SaleReturn,
  type SaleReturnFilter,
  type SaleReturnLine,
  type SaleReturnReason,
} from '../domain/sales';
import { changeOf, linesInvalid, SaleService, type Issue } from './sale.service';

export interface SaleReturnLineInput {
  readonly saleLineId: string;
  /** Whole base units. */
  readonly quantity: number;
  readonly condition: ReturnCondition;
}

export interface SaleReturnInput {
  readonly saleId: string;
  /** Default: today in the company's time zone. */
  readonly returnDate: string | null;
  readonly reason: SaleReturnReason;
  readonly note: string;
  readonly lines: readonly SaleReturnLineInput[];
  /** Money given back. Optional; never more than the eligible part of the returned value. */
  readonly refund: { method: PaymentMethod; amount: number; reference?: string } | null;
  readonly clientRequestId: string | null;
}

const INVALID = 'SALE_RETURN_INVALID';
const DOCUMENT_TYPE = 'sale-return';
const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/** Base units of the line that can still come back. */
export const returnableOf = (line: SaleLine) => line.baseQuantity - line.returned;

/**
 * The most that may be refunded for a return of `value`: the money the customer paid beyond what
 * the sale is still worth after the return. A customer who still owes more gets nothing back.
 */
export const refundableFor = (sale: Sale, value: number) =>
  Math.max(0, Math.min(value, sale.paidAmount - (sale.total - sale.returnedAmount - value)));

export function checkReturnLines(
  sale: Sale,
  lines: readonly SaleReturnLineInput[],
  today: string,
): Issue[] {
  const issues: Issue[] = [];
  const taken = new Map<string, number>();
  lines.forEach((input, index) => {
    const at = (code: string) => issues.push({ line: index, code });
    const line = sale.lines.find((l) => l.id === input.saleLineId);
    if (!line) return at('LINE_NOT_FOUND');
    if (!RETURN_CONDITIONS.includes(input.condition)) at('CONDITION_INVALID');
    if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) return at('QUANTITY_INVALID');
    const sum = (taken.get(line.id) ?? 0) + input.quantity;
    taken.set(line.id, sum);
    if (sum > returnableOf(line)) at('OVER_RETURN');
    // An expired batch never goes back to sellable stock.
    if (line.expiryDate && line.expiryDate < today && input.condition === 'resellable') {
      at('EXPIRED_MUST_BE_DAMAGED');
    }
  });
  if (lines.length === 0) issues.push({ line: -1, code: 'NOTHING_RETURNED' });
  return issues;
}

/**
 * Sales returns, posted at once at the sale's location. In one transaction: the return with its
 * credited values, the sale's returned counters, returned amount and any refund (filtered on the
 * sale's version, so a double submit cannot count twice), and the stock back into the same batch
 * through the InventoryLedger: resellable goods to `available`, damaged ones to `damaged` only.
 */
@Injectable()
export class SaleReturnService {
  constructor(
    private readonly returns: SaleReturnRepository,
    private readonly sales: SaleRepository,
    private readonly saleService: SaleService,
    private readonly locations: LocationRepository,
    private readonly ledger: InventoryLedger,
    private readonly numbers: DocumentNumberService,
    private readonly settings: SettingsService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    access: TenantAccess,
    query: PageQuery<'postedAt'>,
    filter: SaleReturnFilter,
  ): Promise<Page<SaleReturn>> {
    return this.returns.page(locationScopeFor(access, PERMISSION.salesRead), query, filter);
  }

  async get(access: TenantAccess, id: string): Promise<SaleReturn> {
    const found = await this.returns.findById(locationScopeFor(access, PERMISSION.salesRead), id);
    if (!found) throw notFound('Sales return');
    return found;
  }

  async post(actor: TenantActor, input: SaleReturnInput): Promise<SaleReturn> {
    const at = (code: string) => linesInvalid(INVALID, [{ line: -1, code }]);
    if (input.lines.length < 1 || input.lines.length > MAX_DOCUMENT_LINES) throw at('LINE_COUNT');
    if (input.returnDate !== null && !isCalendarDate(input.returnDate)) {
      throw at('RETURN_DATE_INVALID');
    }
    if (!SALE_RETURN_REASONS.includes(input.reason)) throw at('REASON_INVALID');
    if (input.reason === 'other' && !input.note.trim()) throw at('NOTE_REQUIRED');
    if (input.refund) {
      if (!PAYMENT_METHODS.includes(input.refund.method)) throw at('REFUND_METHOD_INVALID');
      if (!isAmount(input.refund.amount)) throw at('REFUND_INVALID');
    }
    try {
      return await this.transactions.run(() => this.postIn(actor, input));
    } catch (error) {
      if (input.clientRequestId && isDuplicate(error)) {
        const first = await this.returns.findByRequest(actor.tenant.scope, input.clientRequestId);
        if (first) return first;
      }
      throw error;
    }
  }

  private async postIn(actor: TenantActor, input: SaleReturnInput): Promise<SaleReturn> {
    const scope = actor.tenant.scope;
    if (input.clientRequestId) {
      const first = await this.returns.findByRequest(scope, input.clientRequestId);
      if (first) return first;
    }
    const sale = await this.saleService.loadFor(
      actor,
      input.saleId,
      PERMISSION.salesReturnsManage,
      'SALE_RETURN_FORBIDDEN',
    );
    if (sale.status !== 'completed') throw conflict('SALE_CANCELLED', 'This sale is cancelled');
    const today = todayIn((await this.settings.get(scope)).timeZone);
    const returnDate = input.returnDate ?? today;
    if (returnDate > today)
      throw linesInvalid(INVALID, [{ line: -1, code: 'RETURN_DATE_IN_FUTURE' }]);
    if (returnDate < sale.saleDate) {
      throw linesInvalid(INVALID, [{ line: -1, code: 'RETURN_BEFORE_SALE' }]);
    }
    const issues = checkReturnLines(sale, input.lines, today);
    if (issues.length > 0) throw linesInvalid(INVALID, issues);

    const manage = locationScopeFor(actor.tenant, PERMISSION.salesReturnsManage);
    const location = await this.locations.findById(manage, sale.locationId);
    if (!location) throw notFound('Location');

    // Values line by line, so that several return lines of one sale line add up exactly.
    const progress = new Map(sale.lines.map((l) => [l.id, { ...l }]));
    const lines: SaleReturnLine[] = input.lines.map((entry) => {
      const line = progress.get(entry.saleLineId)!;
      const value = returnValueOf(line, entry.quantity);
      line.returned += entry.quantity;
      line.returnedValue += value;
      return {
        id: '',
        saleLineId: line.id,
        productId: line.productId,
        sku: line.sku,
        productName: line.productName,
        basePackagingId: line.basePackagingId,
        baseUnitId: line.baseUnitId,
        batchId: line.batchId,
        batchNumber: line.batchNumber,
        expiryDate: line.expiryDate,
        quantity: entry.quantity,
        condition: entry.condition,
        value,
        cost: line.cost,
      };
    });
    const totalValue = lines.reduce((sum, l) => sum + l.value, 0);
    const refundAmount = input.refund?.amount ?? 0;
    if (refundAmount > refundableFor(sale, totalValue)) {
      throw linesInvalid(INVALID, [{ line: -1, code: 'REFUND_TOO_HIGH' }]);
    }

    const number = await this.numbers.next(scope, 'sale-return', location);
    const created = await this.returns.create(scope, {
      number,
      saleId: sale.id,
      saleNumber: sale.number,
      locationId: sale.locationId,
      customerId: sale.customerId,
      customer: sale.customer,
      returnDate,
      reason: input.reason,
      note: input.note.trim(),
      currency: sale.currency,
      lines,
      totalValue,
      refundAmount,
      refundMethod: refundAmount > 0 ? input.refund!.method : null,
      refundReference: refundAmount > 0 ? (input.refund!.reference ?? '').trim() : '',
      clientRequestId: input.clientRequestId,
      postedBy: actor.userId,
    });

    const payments: Payment[] =
      refundAmount > 0
        ? [
            ...sale.payments,
            {
              id: '',
              kind: 'refund',
              method: input.refund!.method,
              amount: refundAmount,
              reference: created.refundReference,
              saleReturnId: created.id,
              recordedBy: actor.userId,
              recordedAt: new Date(),
            },
          ]
        : [...sale.payments];
    const money = {
      status: sale.status,
      total: sale.total,
      returnedAmount: sale.returnedAmount + totalValue,
      paidAmount: sale.paidAmount - refundAmount,
    };
    const updated = await this.sales.update(scope, sale.id, sale.version, {
      ...changeOf(sale),
      lines: sale.lines.map((l) => progress.get(l.id)!),
      returnedAmount: money.returnedAmount,
      paidAmount: money.paidAmount,
      paymentStatus: paymentStatusOf(money),
      payments,
    });
    if (!updated) throw conflict('VERSION_CONFLICT', 'The sale changed meanwhile. Try again');

    await this.ledger.apply(
      actor,
      'sale-return',
      { type: DOCUMENT_TYPE, id: created.id, number },
      lines.map((line) => ({
        locationId: sale.locationId,
        productId: line.productId,
        batchId: line.batchId,
        expiryDate: line.expiryDate,
        delta:
          line.condition === 'resellable'
            ? { available: line.quantity }
            : { damaged: line.quantity },
        entered: {
          packagingId: line.basePackagingId,
          unitId: line.baseUnitId,
          factor: 1,
          quantity: line.quantity,
        },
        cost: line.cost,
      })),
    );
    const entry = auditEntry(actor, 'sale-return.posted', 'sale-return', created.id, {
      number,
      saleId: sale.id,
      reason: input.reason,
      lines: lines.length,
      value: totalValue,
      refunded: refundAmount,
    });
    await this.audit.recordTenant(scope, entry);
    return created;
  }
}
