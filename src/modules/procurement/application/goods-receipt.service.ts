import { Injectable } from '@nestjs/common';
import { conflict, forbidden, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { covers, locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { ProductService } from '../../catalog/application/product.service';
import { BatchService } from '../../inventory/application/batch.service';
import { InventoryLedger } from '../../inventory/application/inventory-ledger';
import { isCalendarDate } from '../../inventory/domain/batch';
import { MAX_DOCUMENT_LINES } from '../../inventory/domain/stock';
import { todayIn } from '../../inventory/domain/stock-status';
import { LocationRepository } from '../../organization/domain/location';
import { DocumentNumberService } from '../../settings/application/document-number.service';
import { SettingsService } from '../../settings/application/settings.service';
import {
  GoodsReceiptRepository,
  lineCost,
  PurchaseOrderRepository,
  RECEIVABLE_STATUSES,
  remainingOf,
  type GoodsReceipt,
  type GoodsReceiptFilter,
  type GoodsReceiptLine,
  type PurchaseOrder,
} from '../domain/procurement';
import { checkReceiptLines, linesInvalid, valueOf, type ReceiptLineInput } from '../domain/rules';
import { contentOf } from './purchase-order.service';

export interface GoodsReceiptInput {
  readonly purchaseOrderId: string;
  readonly receivedDate: string;
  readonly supplierReference: string;
  readonly note: string;
  /** Repeating a request with the same id returns the first GRN instead of a second one. */
  readonly clientRequestId: string | null;
  readonly lines: readonly ReceiptLineInput[];
}

const INVALID = 'RECEIPT_INVALID';
const DOCUMENT_TYPE = 'goods-receipt';
const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/**
 * Goods received notes. Each one, in one transaction: checks the lines against what is still to
 * come on the order, creates or reuses batches (rule R1), stores the GRN with the actual costs of
 * the order, adds the received base units to the order lines and moves its status, and adds the
 * stock through the InventoryLedger — the only writer of stock (R2, R3, R5 come with it). If any
 * step fails, nothing of it stays.
 *
 * A repeated request (same `clientRequestId`) returns the first GRN. Two GRNs for the same
 * remainder at once both write the order; one is retried and then finds nothing left.
 */
@Injectable()
export class GoodsReceiptService {
  constructor(
    private readonly receipts: GoodsReceiptRepository,
    private readonly orders: PurchaseOrderRepository,
    private readonly locations: LocationRepository,
    private readonly products: ProductService,
    private readonly batches: BatchService,
    private readonly ledger: InventoryLedger,
    private readonly numbers: DocumentNumberService,
    private readonly settings: SettingsService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    access: TenantAccess,
    query: PageQuery<'postedAt'>,
    filter: GoodsReceiptFilter,
  ): Promise<Page<GoodsReceipt>> {
    return this.receipts.page(locationScopeFor(access, PERMISSION.procurementRead), query, filter);
  }

  async get(access: TenantAccess, id: string): Promise<GoodsReceipt> {
    const receipt = await this.receipts.findById(
      locationScopeFor(access, PERMISSION.procurementRead),
      id,
    );
    if (!receipt) throw notFound('Goods received note');
    return receipt;
  }

  async post(actor: TenantActor, input: GoodsReceiptInput): Promise<GoodsReceipt> {
    if (input.lines.length < 1 || input.lines.length > MAX_DOCUMENT_LINES) {
      throw linesInvalid(INVALID, [{ line: -1, code: 'LINE_COUNT' }]);
    }
    if (!isCalendarDate(input.receivedDate)) {
      throw linesInvalid(INVALID, [{ line: -1, code: 'RECEIVED_DATE_INVALID' }]);
    }
    try {
      return await this.transactions.run(() => this.postIn(actor, input));
    } catch (error) {
      // Two identical requests at once: the second one finds the first one's GRN.
      if (input.clientRequestId && isDuplicate(error)) {
        const first = await this.receipts.findByRequest(actor.tenant.scope, input.clientRequestId);
        if (first) return first;
      }
      throw error;
    }
  }

  private async postIn(actor: TenantActor, input: GoodsReceiptInput): Promise<GoodsReceipt> {
    const scope = actor.tenant.scope;
    if (input.clientRequestId) {
      const first = await this.receipts.findByRequest(scope, input.clientRequestId);
      if (first) return first;
    }
    const order = await this.loadOrder(actor, input.purchaseOrderId);
    if (!RECEIVABLE_STATUSES.includes(order.status)) {
      throw conflict(
        'PURCHASE_ORDER_NOT_RECEIVABLE',
        'Goods can be received only on a submitted purchase order with something still to come',
      );
    }
    const today = todayIn((await this.settings.get(scope)).timeZone);
    if (input.receivedDate > today) {
      throw linesInvalid(INVALID, [{ line: -1, code: 'RECEIVED_DATE_IN_FUTURE' }]);
    }
    // Batch tracking as it is now; it cannot change any more once the order was submitted (R2).
    const tracks = new Map<string, boolean>();
    for (const productId of new Set(order.lines.map((l) => l.productId))) {
      tracks.set(productId, (await this.products.get(scope, productId)).tracksBatches);
    }
    const { issues, resolved } = checkReceiptLines(order, input.lines, tracks, today);
    if (issues.length > 0) throw linesInvalid(INVALID, issues);

    const receive = locationScopeFor(actor.tenant, PERMISSION.goodsReceivingManage);
    const location = await this.locations.findById(receive, order.locationId);
    if (!location) throw notFound('Location');

    const lines: GoodsReceiptLine[] = [];
    for (const [index, line] of resolved.entries()) {
      const cost = lineCost(line.orderLine);
      const batch = tracks.get(line.orderLine.productId)
        ? await this.batches.ensure(scope, index, {
            productId: line.orderLine.productId,
            batchNumber: line.input.batchNumber!.trim(),
            expiryDate: line.input.expiryDate!,
            manufacturingDate: line.input.manufacturingDate ?? null,
            cost,
          })
        : null;
      lines.push({
        id: '',
        purchaseOrderLineId: line.orderLine.id,
        productId: line.orderLine.productId,
        sku: line.orderLine.sku,
        productName: line.orderLine.productName,
        packagingId: line.packagingId,
        unitId: line.unitId,
        factor: line.factor,
        basePackagingId: line.orderLine.basePackagingId,
        baseUnitId: line.orderLine.baseUnitId,
        quantity: line.input.quantity,
        baseQuantity: line.baseQuantity,
        batchId: batch?.id ?? null,
        batchNumber: batch?.batchNumber ?? null,
        expiryDate: batch?.expiryDate ?? null,
        manufacturingDate: batch ? (line.input.manufacturingDate ?? null) : null,
        cost,
        value: valueOf(cost, line.baseQuantity),
        invoiced: 0,
        returned: 0,
      });
    }

    const number = await this.numbers.next(scope, 'goods-receipt', location);
    const receipt = await this.receipts.create(scope, {
      number,
      purchaseOrderId: order.id,
      purchaseOrderNumber: order.number,
      supplierId: order.supplierId,
      supplier: order.supplier,
      locationId: order.locationId,
      receivedDate: input.receivedDate,
      supplierReference: input.supplierReference.trim(),
      note: input.note.trim(),
      currency: order.currency,
      lines,
      totalValue: lines.reduce((sum, l) => sum + l.value, 0),
      clientRequestId: input.clientRequestId,
      postedBy: actor.userId,
    });

    await this.markReceived(actor, order, receipt);
    await this.ledger.apply(
      actor,
      'purchase-receipt',
      { type: DOCUMENT_TYPE, id: receipt.id, number },
      receipt.lines.map((line) => ({
        locationId: receipt.locationId,
        productId: line.productId,
        batchId: line.batchId,
        expiryDate: line.expiryDate,
        delta: { available: line.baseQuantity },
        entered: {
          packagingId: line.packagingId,
          unitId: line.unitId,
          factor: line.factor,
          quantity: line.quantity,
        },
        cost: line.cost,
      })),
    );
    const entry = auditEntry(actor, 'goods-receipt.posted', 'goods-receipt', receipt.id, {
      number,
      purchaseOrderId: order.id,
      locationId: receipt.locationId,
      lines: receipt.lines.length,
    });
    await this.audit.recordTenant(scope, entry);
    return receipt;
  }

  /** Adds the received base units to the order and moves its status, filtered on its version. */
  private async markReceived(actor: TenantActor, order: PurchaseOrder, receipt: GoodsReceipt) {
    const added = new Map<string, number>();
    for (const line of receipt.lines) {
      added.set(
        line.purchaseOrderLineId,
        (added.get(line.purchaseOrderLineId) ?? 0) + line.baseQuantity,
      );
    }
    const lines = order.lines.map((line) => ({
      ...line,
      received: line.received + (added.get(line.id) ?? 0),
    }));
    const done = lines.every((line) => remainingOf(line) === 0);
    const status = done ? 'received' : 'partially_received';
    const now = new Date();
    const updated = await this.orders.update(actor.tenant.scope, order.id, order.version, {
      ...contentOf(order),
      lines,
      status,
      history:
        status === order.status
          ? order.history
          : [...order.history, { status, by: actor.userId, at: now }],
      cancelReason: order.cancelReason,
      submittedAt: order.submittedAt,
      closedAt: done ? now : order.closedAt,
    });
    if (!updated) {
      throw conflict('VERSION_CONFLICT', 'The purchase order was changed meanwhile. Try again');
    }
  }

  /** Readers without the receiving permission at its location get a 403; others a 404. */
  private async loadOrder(actor: TenantActor, id: string): Promise<PurchaseOrder> {
    const receive = locationScopeFor(actor.tenant, PERMISSION.goodsReceivingManage);
    const order =
      (await this.orders.findById(
        locationScopeFor(actor.tenant, PERMISSION.procurementRead),
        id,
      )) ?? (await this.orders.findById(receive, id));
    if (!order) throw notFound('Purchase order');
    if (!covers(receive, [order.locationId])) {
      throw forbidden(
        'GOODS_RECEIVING_FORBIDDEN',
        'This needs the permission goods-receiving.manage at the receiving location',
      );
    }
    return order;
  }
}
