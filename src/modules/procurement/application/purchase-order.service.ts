import { Injectable } from '@nestjs/common';
import { conflict, DomainError, forbidden, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { covers, locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { maySeeCosts, ProductService } from '../../catalog/application/product.service';
import type { Product } from '../../catalog/domain/product';
import { locationInactive } from '../../inventory/application/inventory-ledger';
import { MAX_DOCUMENT_LINES } from '../../inventory/domain/stock';
import { LocationRepository } from '../../organization/domain/location';
import { CurrencyLockService } from '../../settings/application/currency-lock.service';
import { DocumentNumberService } from '../../settings/application/document-number.service';
import {
  PurchaseOrderRepository,
  type PurchaseOrder,
  type PurchaseOrderChange,
  type PurchaseOrderContent,
  type PurchaseOrderFilter,
  type PurchaseOrderLine,
  type PurchaseOrderStatus,
} from '../domain/procurement';
import {
  checkDates,
  checkOrderLines,
  lineAmounts,
  linesInvalid,
  sumTotals,
  type PurchaseOrderLineInput,
} from '../domain/rules';
import { SupplierService } from './supplier.service';

export interface PurchaseOrderInput {
  readonly supplierId: string;
  /** The branch or warehouse that receives the goods. */
  readonly locationId: string;
  readonly orderDate: string;
  readonly expectedDate: string | null;
  /** The currency the costs were entered in; must be the company's. */
  readonly currency: string;
  readonly note: string;
  readonly lines: readonly PurchaseOrderLineInput[];
}

const INVALID = 'PURCHASE_ORDER_INVALID';
const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;
const versionConflict = () =>
  conflict('VERSION_CONFLICT', 'The purchase order was changed meanwhile. Reload it and try again');
const closed = (code: string) =>
  conflict(code, 'This action is not possible in the purchase order’s current status');
export const costsForbidden = () =>
  forbidden('COSTS_FORBIDDEN', 'Purchase costs need the permission catalog.costs.read');

/**
 * Purchase orders (phase 4). An order never moves stock: goods arrive through goods received
 * notes. Drafts can be edited; submitting fixes the content and locks the packaging levels used
 * (rule R5). Every change filters on `version`, so two parallel actions never both apply.
 *
 * draft ──submit──▶ submitted ──receive part──▶ partially_received ──receive rest──▶ received
 *   │                   │                              │
 *   └──cancel──▶ cancelled ◀──cancel (rest not expected)┘
 */
@Injectable()
export class PurchaseOrderService {
  constructor(
    private readonly orders: PurchaseOrderRepository,
    private readonly suppliers: SupplierService,
    private readonly locations: LocationRepository,
    private readonly products: ProductService,
    private readonly currency: CurrencyLockService,
    private readonly numbers: DocumentNumberService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    access: TenantAccess,
    query: PageQuery<'createdAt' | 'orderDate'>,
    filter: PurchaseOrderFilter,
  ): Promise<Page<PurchaseOrder>> {
    return this.orders.page(locationScopeFor(access, PERMISSION.procurementRead), query, filter);
  }

  /** Visible with `procurement.read` at its receiving location. */
  async get(access: TenantAccess, id: string): Promise<PurchaseOrder> {
    const order = await this.orders.findById(
      locationScopeFor(access, PERMISSION.procurementRead),
      id,
    );
    if (!order) throw notFound('Purchase order');
    return order;
  }

  async create(
    actor: TenantActor,
    input: PurchaseOrderInput & { clientRequestId: string | null },
  ): Promise<PurchaseOrder> {
    precheck(actor, input);
    try {
      return await this.transactions.run(async () => {
        const scope = actor.tenant.scope;
        if (input.clientRequestId) {
          const first = await this.orders.findByRequest(scope, input.clientRequestId);
          if (first) return first;
        }
        const { content, location } = await this.build(actor, input);
        const number = await this.numbers.next(scope, 'purchase-order', location);
        const order = await this.orders.create(scope, {
          ...content,
          number,
          status: 'draft',
          history: [{ status: 'draft', by: actor.userId, at: new Date() }],
          clientRequestId: input.clientRequestId,
          createdBy: actor.userId,
        });
        await this.record(actor, 'purchase-order.created', order);
        return order;
      });
    } catch (error) {
      if (input.clientRequestId && isDuplicate(error)) {
        const first = await this.orders.findByRequest(actor.tenant.scope, input.clientRequestId);
        if (first) return first;
      }
      throw error;
    }
  }

  /** Drafts only. The receiving location may change to another one the actor manages. */
  async update(
    actor: TenantActor,
    id: string,
    expectedVersion: number,
    input: PurchaseOrderInput,
  ): Promise<PurchaseOrder> {
    precheck(actor, input);
    return this.transactions.run(async () => {
      const order = await this.load(actor, id);
      if (order.status !== 'draft') throw closed('PURCHASE_ORDER_NOT_DRAFT');
      if (order.version !== expectedVersion) throw versionConflict();
      const { content } = await this.build(actor, input);
      const updated = await this.change(actor, order, order.status, content);
      await this.record(actor, 'purchase-order.updated', updated);
      return updated;
    });
  }

  /** Draft to submitted. Repeating it on a submitted order changes nothing. */
  async submit(actor: TenantActor, id: string): Promise<PurchaseOrder> {
    return this.transactions.run(async () => {
      const order = await this.load(actor, id);
      if (order.status !== 'draft') {
        if (order.status === 'cancelled') throw closed('PURCHASE_ORDER_CANCELLED');
        return order;
      }
      const scope = actor.tenant.scope;
      await this.suppliers.activeForDocument(actor, order.supplierId);
      const active = new Set(await this.locations.findActiveIds(scope));
      if (!active.has(order.locationId)) throw locationInactive();
      const products = await this.productsOf(
        actor,
        order.lines.map((l) => l.productId),
      );
      const issues = checkOrderLines(order.lines, products);
      if (issues.length > 0) throw linesInvalid(INVALID, issues);
      // Rule R5: the levels on the order and the base level, which receipts may count in.
      for (const [productId, levels] of levelsByProduct(order.lines)) {
        await this.products.recordStockUse(actor, productId, levels);
      }
      const updated = await this.change(actor, order, 'submitted', { submittedAt: new Date() });
      await this.record(actor, 'purchase-order.submitted', updated);
      return updated;
    });
  }

  /**
   * Drafts and submitted orders are cancelled without effect. A partially received order is
   * closed: what arrived stays, the rest is no longer expected. Repeating it changes nothing.
   */
  async cancel(actor: TenantActor, id: string, reason: string): Promise<PurchaseOrder> {
    return this.transactions.run(async () => {
      const order = await this.load(actor, id);
      if (order.status === 'cancelled') return order;
      if (order.status === 'received') throw closed('PURCHASE_ORDER_CLOSED');
      const updated = await this.change(actor, order, 'cancelled', {
        cancelReason: reason.trim() || null,
        closedAt: new Date(),
      });
      await this.record(actor, 'purchase-order.cancelled', updated);
      return updated;
    });
  }

  /** The order, if the actor manages orders at its location; readers get a 403, others a 404. */
  private async load(actor: TenantActor, id: string): Promise<PurchaseOrder> {
    const order = await this.orders.findById(
      locationScopeFor(actor.tenant, PERMISSION.procurementRead),
      id,
    );
    const manage = locationScopeFor(actor.tenant, PERMISSION.purchaseOrdersManage);
    if (!order) {
      // Managers without the read permission still reach the orders of their locations.
      const own = await this.orders.findById(manage, id);
      if (!own) throw notFound('Purchase order');
      return own;
    }
    if (!covers(manage, [order.locationId])) {
      throw forbidden(
        'PURCHASE_ORDER_FORBIDDEN',
        'This needs the permission purchase-orders.manage at the receiving location',
      );
    }
    return order;
  }

  private async build(actor: TenantActor, input: PurchaseOrderInput) {
    const manage = locationScopeFor(actor.tenant, PERMISSION.purchaseOrdersManage);
    const location = await this.locations.findById(manage, input.locationId);
    if (!location) throw notFound('Location');
    if (location.status !== 'active') throw locationInactive();
    const supplier = await this.suppliers.activeForDocument(actor, input.supplierId);

    const products = await this.productsOf(
      actor,
      input.lines.map((l) => l.productId),
    );
    const issues = checkOrderLines(input.lines, products);
    if (issues.length > 0) throw linesInvalid(INVALID, issues);
    const currency = (await this.currency.lockFor(actor, input.currency)).code;

    const lines: PurchaseOrderLine[] = input.lines.map((line) => {
      const product = products.get(line.productId)!;
      const level = product.packaging.find((p) => p.id === line.packagingId)!;
      const base = product.packaging.find((p) => p.factor === 1)!;
      const amounts = lineAmounts(line.quantity, line.unitCost, line.discount, line.taxRate)!;
      return {
        id: '',
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        tracksBatches: product.tracksBatches,
        packagingId: level.id,
        unitId: level.unitId,
        factor: level.factor,
        basePackagingId: base.id,
        baseUnitId: base.unitId,
        quantity: line.quantity,
        baseQuantity: line.quantity * level.factor,
        unitCost: line.unitCost,
        taxRate: line.taxRate,
        ...amounts,
        received: 0,
      };
    });
    const totals = sumTotals(lines);
    if (!totals) throw linesInvalid(INVALID, [{ line: -1, code: 'AMOUNT_INVALID' }]);
    const content: PurchaseOrderContent = {
      supplierId: supplier.id,
      supplier: { code: supplier.code, name: supplier.name },
      locationId: location.id,
      orderDate: input.orderDate,
      expectedDate: input.expectedDate,
      currency,
      note: input.note.trim(),
      lines,
      totals,
    };
    return { content, location: { id: location.id, code: location.code } };
  }

  private async productsOf(actor: TenantActor, ids: readonly string[]) {
    const products = new Map<string, Product | null>();
    for (const id of new Set(ids)) {
      // Another company's product does not exist here, like a missing one.
      products.set(id, await this.products.get(actor.tenant.scope, id).catch(() => null));
    }
    return products;
  }

  private async change(
    actor: TenantActor,
    order: PurchaseOrder,
    status: PurchaseOrderStatus,
    change: Partial<PurchaseOrderChange>,
  ): Promise<PurchaseOrder> {
    const updated = await this.orders.update(actor.tenant.scope, order.id, order.version, {
      ...contentOf(order),
      status,
      history:
        status === order.status
          ? order.history
          : [...order.history, { status, by: actor.userId, at: new Date() }],
      cancelReason: order.cancelReason,
      submittedAt: order.submittedAt,
      closedAt: order.closedAt,
      ...change,
    });
    if (!updated) throw versionConflict();
    return updated;
  }

  private async record(actor: TenantActor, action: string, order: PurchaseOrder) {
    const entry = auditEntry(actor, action, 'purchase-order', order.id, {
      number: order.number,
      supplierId: order.supplierId,
      locationId: order.locationId,
      status: order.status,
    });
    await this.audit.recordTenant(actor.tenant.scope, entry);
  }
}

export const contentOf = (order: PurchaseOrder): PurchaseOrderContent => ({
  supplierId: order.supplierId,
  supplier: order.supplier,
  locationId: order.locationId,
  orderDate: order.orderDate,
  expectedDate: order.expectedDate,
  currency: order.currency,
  note: order.note,
  lines: order.lines,
  totals: order.totals,
});

function precheck(actor: TenantActor, input: PurchaseOrderInput) {
  if (!maySeeCosts(actor.tenant)) throw costsForbidden();
  if (input.lines.length < 1 || input.lines.length > MAX_DOCUMENT_LINES) {
    throw linesInvalid(INVALID, [{ line: -1, code: 'LINE_COUNT' }]);
  }
  const dates = checkDates(input.orderDate, input.expectedDate);
  if (dates)
    throw new DomainError('validation', INVALID, 'Check the dates', [{ line: -1, code: dates }]);
}

/** Levels used per product, both in a fixed order so transactions meet records in one order. */
function levelsByProduct(lines: readonly PurchaseOrderLine[]): [string, string[]][] {
  const used = new Map<string, Set<string>>();
  for (const line of lines) {
    const levels = used.get(line.productId) ?? new Set<string>();
    levels.add(line.packagingId).add(line.basePackagingId);
    used.set(line.productId, levels);
  }
  return [...used]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, levels]) => [id, [...levels].sort()]);
}
