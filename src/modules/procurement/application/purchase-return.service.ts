import { Injectable } from '@nestjs/common';
import { conflict, forbidden, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { covers, locationScopeFor } from '../../../core/tenancy/location-scope';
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
import {
  GoodsReceiptRepository,
  PurchaseReturnRepository,
  RETURN_REASONS,
  type GoodsReceipt,
  type PurchaseReturn,
  type PurchaseReturnLine,
  type ReturnFilter,
  type ReturnReason,
} from '../domain/procurement';
import { checkReturnLines, linesInvalid, valueOf, type ReturnLineInput } from '../domain/rules';

export interface PurchaseReturnInput {
  readonly goodsReceiptId: string;
  readonly returnDate: string;
  readonly reason: ReturnReason;
  readonly note: string;
  readonly clientRequestId: string | null;
  readonly lines: readonly ReturnLineInput[];
}

const INVALID = 'RETURN_INVALID';
const DOCUMENT_TYPE = 'purchase-return';
const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/**
 * Purchase returns: received goods go back to the supplier from the location that received them,
 * from the same batch. Posted at once, in one transaction: the return, the returned counters of
 * the GRN lines, and the stock decrease through the InventoryLedger, which refuses to go below
 * zero (`INSUFFICIENT_STOCK`).
 */
@Injectable()
export class PurchaseReturnService {
  constructor(
    private readonly returns: PurchaseReturnRepository,
    private readonly receipts: GoodsReceiptRepository,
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
    filter: ReturnFilter,
  ): Promise<Page<PurchaseReturn>> {
    return this.returns.page(locationScopeFor(access, PERMISSION.procurementRead), query, filter);
  }

  async get(access: TenantAccess, id: string): Promise<PurchaseReturn> {
    const found = await this.returns.findById(
      locationScopeFor(access, PERMISSION.procurementRead),
      id,
    );
    if (!found) throw notFound('Purchase return');
    return found;
  }

  async post(actor: TenantActor, input: PurchaseReturnInput): Promise<PurchaseReturn> {
    const at = (code: string) => linesInvalid(INVALID, [{ line: -1, code }]);
    if (input.lines.length < 1 || input.lines.length > MAX_DOCUMENT_LINES) throw at('LINE_COUNT');
    if (!isCalendarDate(input.returnDate)) throw at('RETURN_DATE_INVALID');
    if (!RETURN_REASONS.includes(input.reason)) throw at('REASON_INVALID');
    if (input.reason === 'other' && !input.note.trim()) throw at('NOTE_REQUIRED');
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

  private async postIn(actor: TenantActor, input: PurchaseReturnInput): Promise<PurchaseReturn> {
    const scope = actor.tenant.scope;
    if (input.clientRequestId) {
      const first = await this.returns.findByRequest(scope, input.clientRequestId);
      if (first) return first;
    }
    const receipt = await this.loadReceipt(actor, input.goodsReceiptId);
    const today = todayIn((await this.settings.get(scope)).timeZone);
    if (input.returnDate > today) {
      throw linesInvalid(INVALID, [{ line: -1, code: 'RETURN_DATE_IN_FUTURE' }]);
    }
    if (input.returnDate < receipt.receivedDate) {
      throw linesInvalid(INVALID, [{ line: -1, code: 'RETURN_BEFORE_RECEIPT' }]);
    }
    const issues = checkReturnLines(receipt, input.lines);
    if (issues.length > 0) throw linesInvalid(INVALID, issues);

    const manage = locationScopeFor(actor.tenant, PERMISSION.purchaseReturnsManage);
    const location = await this.locations.findById(manage, receipt.locationId);
    if (!location) throw notFound('Location');

    const lines: PurchaseReturnLine[] = input.lines.map((entry) => {
      const line = receipt.lines.find((l) => l.id === entry.goodsReceiptLineId)!;
      return {
        id: '',
        goodsReceiptLineId: line.id,
        productId: line.productId,
        sku: line.sku,
        productName: line.productName,
        basePackagingId: line.basePackagingId,
        baseUnitId: line.baseUnitId,
        batchId: line.batchId,
        batchNumber: line.batchNumber,
        expiryDate: line.expiryDate,
        quantity: entry.quantity,
        cost: line.cost,
        value: valueOf(line.cost, entry.quantity),
      };
    });
    const number = await this.numbers.next(scope, 'purchase-return', location);
    const created = await this.returns.create(scope, {
      number,
      supplierId: receipt.supplierId,
      supplier: receipt.supplier,
      goodsReceiptId: receipt.id,
      goodsReceiptNumber: receipt.number,
      purchaseOrderId: receipt.purchaseOrderId,
      purchaseOrderNumber: receipt.purchaseOrderNumber,
      locationId: receipt.locationId,
      returnDate: input.returnDate,
      reason: input.reason,
      note: input.note.trim(),
      currency: receipt.currency,
      lines,
      totalValue: lines.reduce((sum, l) => sum + l.value, 0),
      clientRequestId: input.clientRequestId,
      postedBy: actor.userId,
    });

    const updated = await this.receipts.updateLines(
      scope,
      receipt.id,
      receipt.version,
      receipt.lines.map((line) => ({
        ...line,
        returned:
          line.returned +
          lines
            .filter((l) => l.goodsReceiptLineId === line.id)
            .reduce((sum, l) => sum + l.quantity, 0),
      })),
    );
    if (!updated) throw conflict('VERSION_CONFLICT', 'The goods received note changed meanwhile');

    await this.ledger.apply(
      actor,
      'purchase-return',
      { type: DOCUMENT_TYPE, id: created.id, number },
      lines.map((line) => ({
        locationId: receipt.locationId,
        productId: line.productId,
        batchId: line.batchId,
        expiryDate: line.expiryDate,
        delta: { available: -line.quantity },
        entered: {
          packagingId: line.basePackagingId,
          unitId: line.baseUnitId,
          factor: 1,
          quantity: -line.quantity,
        },
        cost: line.cost,
      })),
    );
    const entry = auditEntry(actor, 'purchase-return.posted', 'purchase-return', created.id, {
      number,
      goodsReceiptId: receipt.id,
      reason: input.reason,
      lines: lines.length,
    });
    await this.audit.recordTenant(scope, entry);
    return created;
  }

  private async loadReceipt(actor: TenantActor, id: string): Promise<GoodsReceipt> {
    const manage = locationScopeFor(actor.tenant, PERMISSION.purchaseReturnsManage);
    const receipt =
      (await this.receipts.findById(
        locationScopeFor(actor.tenant, PERMISSION.procurementRead),
        id,
      )) ?? (await this.receipts.findById(manage, id));
    if (!receipt) throw notFound('Goods received note');
    if (!covers(manage, [receipt.locationId])) {
      throw forbidden(
        'PURCHASE_RETURN_FORBIDDEN',
        'This needs the permission purchase-returns.manage at the receiving location',
      );
    }
    return receipt;
  }
}
