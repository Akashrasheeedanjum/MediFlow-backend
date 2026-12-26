import { Injectable } from '@nestjs/common';
import { conflict, DomainError, forbidden, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { covers, locationScopeFor, narrowTo } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { ProductService } from '../../catalog/application/product.service';
import type { Product } from '../../catalog/domain/product';
import { BatchService } from '../../inventory/application/batch.service';
import { InventoryLedger, locationInactive } from '../../inventory/application/inventory-ledger';
import { BalanceRepository, MAX_DOCUMENT_LINES } from '../../inventory/domain/stock';
import { todayIn } from '../../inventory/domain/stock-status';
import { LocationRepository, type Location } from '../../organization/domain/location';
import { DocumentNumberService } from '../../settings/application/document-number.service';
import { SettingsService } from '../../settings/application/settings.service';
import { TaxClassService } from '../../settings/application/tax-class.service';
import type { StoredCompanySettings } from '../../settings/domain/company-settings';
import type { TaxClass } from '../../settings/domain/tax';
import { isAmount, priceSale } from '../domain/pricing';
import {
  balanceOf,
  PAYMENT_METHODS,
  paymentStatusOf,
  SaleRepository,
  type Customer,
  type CustomerSnapshot,
  type LocationSnapshot,
  type Payment,
  type PaymentMethod,
  type Sale,
  type SaleFilter,
  type SaleLine,
  type SalesSummary,
  type SaleTotals,
} from '../domain/sales';
import { CustomerService } from './customer.service';

export interface SaleLineInput {
  readonly productId: string;
  readonly packagingId: string;
  /** Whole number of the packaging level. */
  readonly quantity: number;
  /** Required exactly when the product tracks batches. */
  readonly batchId?: string | null;
  /** Line discount, minor units. Needs `sales.discount`. */
  readonly discount?: number;
}

export interface PaymentInput {
  readonly method: PaymentMethod;
  readonly amount: number;
  readonly reference?: string;
}

export interface SaleInput {
  readonly locationId: string;
  /** Null for a walk-in customer. */
  readonly customerId: string | null;
  readonly lines: readonly SaleLineInput[];
  /** Discount on the whole sale, minor units. Needs `sales.discount`. */
  readonly saleDiscount: number;
  readonly payments: readonly PaymentInput[];
  readonly note: string;
  /** Repeating a checkout with the same id returns the first sale instead of a second one. */
  readonly clientRequestId: string | null;
}

export interface SalePreview extends SaleTotals {
  readonly currency: string;
  readonly pricesIncludeTax: boolean;
  readonly saleDiscount: number;
  readonly lines: readonly SaleLine[];
}

export interface Issue {
  readonly line: number;
  readonly code: string;
}

export const SALE_INVALID = 'SALE_INVALID';
export const linesInvalid = (code: string, issues: readonly Issue[]) =>
  new DomainError('validation', code, 'Some lines are invalid', issues);
const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;
const versionConflict = () =>
  conflict('VERSION_CONFLICT', 'The sale was changed meanwhile. Reload it and try again');

export const DOCUMENT_TYPE = 'sale';

/** The tax class of a product: its own, else the company default, else none (0 %). */
export function taxOfProduct(
  product: Pick<Product, 'taxClassId'>,
  classes: readonly TaxClass[],
): { taxClassId: string | null; rate: number } {
  const own = product.taxClassId ? classes.find((c) => c.id === product.taxClassId) : undefined;
  if (own) return { taxClassId: own.id, rate: own.rate };
  const fallback = classes.find((c) => c.isDefault && c.status === 'active');
  return fallback
    ? { taxClassId: fallback.id, rate: fallback.rate }
    : { taxClassId: null, rate: 0 };
}

export const locationSnapshotOf = (l: Location): LocationSnapshot => ({
  code: l.code,
  name: l.name,
  phone: l.phone,
  address: l.address,
  city: l.city,
});

export const customerSnapshotOf = (c: Customer): CustomerSnapshot => ({
  code: c.code,
  name: c.name,
  phone: c.phone,
  email: c.email,
  taxNumber: c.taxNumber,
});

function checkPayments(payments: readonly PaymentInput[]): Issue[] {
  return payments.flatMap((p, index): Issue[] => {
    if (!(PAYMENT_METHODS as readonly string[]).includes(p.method)) {
      return [{ line: index, code: 'PAYMENT_METHOD_INVALID' }];
    }
    if (!isAmount(p.amount) || p.amount < 1) return [{ line: index, code: 'PAYMENT_INVALID' }];
    if ((p.reference ?? '').length > 100) return [{ line: index, code: 'REFERENCE_TOO_LONG' }];
    return [];
  });
}

/**
 * Sales at the point of sale. A checkout, in one transaction: re-reads prices, tax classes,
 * batches and stock (nothing the client sends about money or stock is trusted), numbers the
 * sale, stores it with copies of everything it depends on, and takes the stock out through the
 * InventoryLedger, which refuses to go below zero. Payments are recorded by hand.
 */
@Injectable()
export class SaleService {
  constructor(
    private readonly sales: SaleRepository,
    private readonly customers: CustomerService,
    private readonly locations: LocationRepository,
    private readonly products: ProductService,
    private readonly batches: BatchService,
    private readonly balances: BalanceRepository,
    private readonly ledger: InventoryLedger,
    private readonly numbers: DocumentNumberService,
    private readonly settings: SettingsService,
    private readonly taxClasses: TaxClassService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    access: TenantAccess,
    query: PageQuery<'postedAt' | 'saleDate' | 'total'>,
    filter: SaleFilter,
  ): Promise<Page<Sale>> {
    return this.sales.page(locationScopeFor(access, PERMISSION.salesRead), query, filter);
  }

  summary(access: TenantAccess, filter: SaleFilter): Promise<SalesSummary> {
    return this.sales.summary(locationScopeFor(access, PERMISSION.salesRead), filter);
  }

  async get(access: TenantAccess, id: string): Promise<Sale> {
    const sale = await this.sales.findById(locationScopeFor(access, PERMISSION.salesRead), id);
    if (!sale) throw notFound('Sale');
    return sale;
  }

  /** The totals a checkout would post now, without saving anything. */
  async preview(actor: TenantActor, input: SaleInput): Promise<SalePreview> {
    checkShape(input);
    // Outside a transaction, so independent reads go out together: the register asks for a
    // preview after every change and waits for it.
    const [settings, location] = await Promise.all([
      this.settings.get(actor.tenant.scope),
      this.sellingLocation(actor, input.locationId),
    ]);
    const built = await this.build(actor, input, location, settings, { parallel: true });
    return {
      currency: built.currency,
      pricesIncludeTax: settings.pricesIncludeTax,
      saleDiscount: input.saleDiscount,
      lines: built.lines,
      ...built.totals,
    };
  }

  async post(actor: TenantActor, input: SaleInput): Promise<Sale> {
    checkShape(input);
    const paymentIssues = checkPayments(input.payments);
    if (paymentIssues.length > 0) {
      throw new DomainError(
        'validation',
        'PAYMENT_INVALID',
        'Some payments are invalid',
        paymentIssues,
      );
    }
    try {
      return await this.transactions.run(() => this.postIn(actor, input));
    } catch (error) {
      // Two identical checkouts at once: the second one finds the first one's sale.
      if (input.clientRequestId && isDuplicate(error)) {
        const first = await this.sales.findByRequest(actor.tenant.scope, input.clientRequestId);
        if (first) return first;
      }
      throw error;
    }
  }

  private async postIn(actor: TenantActor, input: SaleInput): Promise<Sale> {
    const scope = actor.tenant.scope;
    if (input.clientRequestId) {
      const first = await this.sales.findByRequest(scope, input.clientRequestId);
      if (first) return first;
    }
    const settings = await this.settings.get(scope);
    const location = await this.sellingLocation(actor, input.locationId);
    const built = await this.build(actor, input, location, settings);
    const paid = input.payments.reduce((sum, p) => sum + p.amount, 0);
    if (paid > built.totals.total) {
      throw conflict('PAYMENT_EXCEEDS_BALANCE', 'Payments are more than the sale total');
    }
    const customer = input.customerId
      ? await this.customers.activeForSale(actor, input.customerId)
      : null;
    const now = new Date();
    const payments: Payment[] = input.payments.map((p) => ({
      id: '',
      kind: 'payment',
      method: p.method,
      amount: p.amount,
      reference: (p.reference ?? '').trim(),
      saleReturnId: null,
      recordedBy: actor.userId,
      recordedAt: now,
    }));
    const number = await this.numbers.next(scope, 'sale', location);
    const money = { total: built.totals.total, returnedAmount: 0, paidAmount: paid };
    const sale = await this.sales.create(scope, {
      number,
      status: 'completed',
      locationId: location.id,
      location: locationSnapshotOf(location),
      customerId: customer?.id ?? null,
      customer: customer ? customerSnapshotOf(customer) : null,
      saleDate: todayIn(settings.timeZone),
      currency: built.currency,
      pricesIncludeTax: settings.pricesIncludeTax,
      taxRounding: settings.taxRounding,
      lines: built.lines,
      ...built.totals,
      saleDiscount: input.saleDiscount,
      returnedAmount: 0,
      paidAmount: paid,
      paymentStatus: paymentStatusOf({ ...money, status: 'completed' }),
      payments,
      note: input.note.trim(),
      history: [{ status: 'completed', by: actor.userId, at: now }],
      cancelReason: null,
      clientRequestId: input.clientRequestId,
      createdBy: actor.userId,
      postedBy: actor.userId,
    });

    try {
      await this.ledger.apply(
        actor,
        'sale',
        { type: DOCUMENT_TYPE, id: sale.id, number },
        sale.lines.map((line) => ({
          locationId: sale.locationId,
          productId: line.productId,
          batchId: line.batchId,
          expiryDate: line.expiryDate,
          delta: { available: -line.baseQuantity },
          entered: {
            packagingId: line.packagingId,
            unitId: line.unitId,
            factor: line.factor,
            quantity: -line.quantity,
          },
          cost: line.cost,
        })),
      );
    } catch (error) {
      throw shortOfStock(error);
    }
    const entry = auditEntry(actor, 'sale.posted', 'sale', sale.id, {
      number,
      locationId: sale.locationId,
      lines: sale.lines.length,
      total: sale.total,
    });
    await this.audit.recordTenant(scope, entry);
    return sale;
  }

  /** A further payment against what is still owed. `expectedVersion` stops a double submit. */
  async addPayment(
    actor: TenantActor,
    id: string,
    expectedVersion: number,
    input: PaymentInput,
  ): Promise<Sale> {
    const issues = checkPayments([input]);
    if (issues.length > 0) {
      throw new DomainError('validation', 'PAYMENT_INVALID', 'The payment is invalid', issues);
    }
    return this.transactions.run(async () => {
      const sale = await this.loadFor(
        actor,
        id,
        PERMISSION.salesPaymentsManage,
        'SALE_PAYMENT_FORBIDDEN',
      );
      if (sale.version !== expectedVersion) throw versionConflict();
      if (sale.status !== 'completed') throw conflict('SALE_CANCELLED', 'This sale is cancelled');
      if (input.amount > balanceOf(sale)) {
        throw conflict('PAYMENT_EXCEEDS_BALANCE', 'The payment is more than what is still owed');
      }
      const payments: Payment[] = [
        ...sale.payments,
        {
          id: '',
          kind: 'payment',
          method: input.method,
          amount: input.amount,
          reference: (input.reference ?? '').trim(),
          saleReturnId: null,
          recordedBy: actor.userId,
          recordedAt: new Date(),
        },
      ];
      const paidAmount = sale.paidAmount + input.amount;
      const updated = await this.sales.update(actor.tenant.scope, sale.id, sale.version, {
        ...changeOf(sale),
        payments,
        paidAmount,
        paymentStatus: paymentStatusOf({ ...sale, paidAmount }),
      });
      if (!updated) throw versionConflict();
      const entry = auditEntry(actor, 'sale.payment-recorded', 'sale', sale.id, {
        number: sale.number,
        method: input.method,
        amount: input.amount,
      });
      await this.audit.recordTenant(actor.tenant.scope, entry);
      return updated;
    });
  }

  /**
   * Cancels a sale that has no returns: the stock goes back to the same batches through the
   * ledger (`sale-cancel`) and money already taken is recorded as refunded. The sale stays, with
   * its history; it is never deleted.
   */
  async cancel(
    actor: TenantActor,
    id: string,
    input: { expectedVersion: number; reason: string; refundMethod: PaymentMethod | null },
  ): Promise<Sale> {
    const reason = input.reason.trim();
    if (!reason) throw linesInvalid('CANCEL_INVALID', [{ line: -1, code: 'REASON_REQUIRED' }]);
    if (reason.length > 500) {
      throw linesInvalid('CANCEL_INVALID', [{ line: -1, code: 'REASON_TOO_LONG' }]);
    }
    return this.transactions.run(async () => {
      const sale = await this.loadFor(actor, id, PERMISSION.salesCancel, 'SALE_CANCEL_FORBIDDEN');
      if (sale.version !== input.expectedVersion) throw versionConflict();
      if (sale.status !== 'completed') throw conflict('SALE_CANCELLED', 'This sale is cancelled');
      if (sale.returnedAmount > 0 || sale.lines.some((l) => l.returned > 0)) {
        throw conflict('SALE_HAS_RETURNS', 'This sale has returns. Return the rest instead');
      }
      if (sale.paidAmount > 0 && !input.refundMethod) {
        throw linesInvalid('CANCEL_INVALID', [{ line: -1, code: 'REFUND_METHOD_REQUIRED' }]);
      }
      const now = new Date();
      const payments: Payment[] =
        sale.paidAmount > 0
          ? [
              ...sale.payments,
              {
                id: '',
                kind: 'refund',
                method: input.refundMethod!,
                amount: sale.paidAmount,
                reference: '',
                saleReturnId: null,
                recordedBy: actor.userId,
                recordedAt: now,
              },
            ]
          : [...sale.payments];
      const updated = await this.sales.update(actor.tenant.scope, sale.id, sale.version, {
        ...changeOf(sale),
        status: 'cancelled',
        payments,
        paidAmount: 0,
        paymentStatus: 'unpaid',
        history: [...sale.history, { status: 'cancelled', by: actor.userId, at: now }],
        cancelReason: reason,
      });
      if (!updated) throw versionConflict();
      await this.ledger.apply(
        actor,
        'sale-cancel',
        { type: DOCUMENT_TYPE, id: sale.id, number: sale.number },
        sale.lines.map((line) => ({
          locationId: sale.locationId,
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
      const entry = auditEntry(actor, 'sale.cancelled', 'sale', sale.id, {
        number: sale.number,
        reason,
        refunded: sale.paidAmount,
      });
      await this.audit.recordTenant(actor.tenant.scope, entry);
      return updated;
    });
  }

  /** Readers without `permission` at the sale's location get a 403; others a 404. */
  async loadFor(
    actor: TenantActor,
    id: string,
    permission: string,
    forbiddenCode: string,
  ): Promise<Sale> {
    const allowed = locationScopeFor(actor.tenant, permission);
    const sale =
      (await this.sales.findById(locationScopeFor(actor.tenant, PERMISSION.salesRead), id)) ??
      (await this.sales.findById(allowed, id));
    if (!sale) throw notFound('Sale');
    if (!covers(allowed, [sale.locationId])) {
      throw forbidden(
        forbiddenCode,
        `This needs the permission ${permission} at the sale's location`,
      );
    }
    return sale;
  }

  /** An active location where the actor may sell. Elsewhere it does not exist for them. */
  private async sellingLocation(actor: TenantActor, locationId: string): Promise<Location> {
    const scope = narrowTo(locationScopeFor(actor.tenant, PERMISSION.salesCreate), locationId);
    const location = await this.locations.findById(scope, locationId);
    if (!location) throw notFound('Location');
    if (location.status !== 'active') throw locationInactive();
    return location;
  }

  /** Checks every line against the catalog, batches and stock, and prices the sale. */
  private async build(
    actor: TenantActor,
    input: SaleInput,
    location: Location,
    settings: StoredCompanySettings,
    /** Only outside a transaction: a MongoDB transaction must not run operations concurrently. */
    { parallel = false }: { parallel?: boolean } = {},
  ): Promise<{ currency: string; lines: SaleLine[]; totals: SaleTotals }> {
    const scope = actor.tenant.scope;
    const all = async <T>(tasks: (() => Promise<T>)[]): Promise<T[]> => {
      if (parallel) return Promise.all(tasks.map((task) => task()));
      const results: T[] = [];
      for (const task of tasks) results.push(await task());
      return results;
    };
    if (!settings.currency) {
      throw conflict('CURRENCY_REQUIRED', 'Choose the company currency before selling');
    }
    const discounted = input.saleDiscount > 0 || input.lines.some((l) => (l.discount ?? 0) > 0);
    if (
      discounted &&
      !covers(locationScopeFor(actor.tenant, PERMISSION.salesDiscount), [location.id])
    ) {
      throw forbidden('DISCOUNT_FORBIDDEN', 'Discounts need the permission sales.discount here');
    }
    const today = todayIn(settings.timeZone);
    const batchIds = [
      ...new Set(input.lines.map((l) => l.batchId).filter((b): b is string => !!b)),
    ];
    const loadProducts = () =>
      this.products.getMany(scope, [...new Set(input.lines.map((l) => l.productId))]);
    const loadBatches = () => this.batches.findByIds(scope, batchIds);
    const loadClasses = () => this.taxClasses.list(scope);
    const [productList, batchList, classes] = parallel
      ? await Promise.all([loadProducts(), loadBatches(), loadClasses()])
      : ([await loadProducts(), await loadBatches(), await loadClasses()] as const);
    const products = new Map(productList.map((p) => [p.id, p]));
    const batches = new Map(batchList.map((b) => [b.id, b]));

    const issues: Issue[] = [];
    const seen = new Set<string>();
    const resolved = input.lines.map((line, index) => {
      const at = (code: string): null => {
        issues.push({ line: index, code });
        return null;
      };
      const product = products.get(line.productId);
      if (!product) return at('PRODUCT_NOT_FOUND');
      if (product.status !== 'active') at('PRODUCT_NOT_ACTIVE');
      if (product.currency && product.currency !== settings.currency) at('CURRENCY_MISMATCH');
      const level = product.packaging.find((p) => p.id === line.packagingId);
      const base = product.packaging.find((p) => p.factor === 1);
      if (!level || !base) return at('PACKAGING_NOT_FOUND');
      if (level.status !== 'active') at('PACKAGING_INACTIVE');
      if (!level.sellable) at('PACKAGING_NOT_SELLABLE');
      if (level.price === null) at('PRICE_MISSING');
      if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) return at('QUANTITY_INVALID');
      const baseQuantity = line.quantity * level.factor;
      if (!Number.isSafeInteger(baseQuantity)) return at('QUANTITY_INVALID');
      let batch = null;
      if (product.tracksBatches) {
        if (!line.batchId) at('BATCH_REQUIRED');
        else {
          batch = batches.get(line.batchId) ?? null;
          // Another product's or another company's batch does not exist here.
          if (!batch || batch.productId !== product.id) {
            batch = null;
            at('BATCH_NOT_FOUND');
          } else if (batch.expiryDate < today) at('BATCH_EXPIRED');
        }
      } else if (line.batchId) at('BATCH_NOT_TRACKED');
      const key = `${product.id}:${level.id}:${line.batchId ?? ''}`;
      if (seen.has(key)) at('DUPLICATE_LINE');
      seen.add(key);
      return { product, level, base, baseQuantity, batch };
    });
    if (issues.length > 0) throw linesInvalid(SALE_INVALID, issues);
    const ready = resolved.map((r) => r!);

    // Stock at the location, per product and batch; the ledger checks again when it writes.
    const wanted = new Map<string, { productId: string; batchId: string | null; total: number }>();
    ready.forEach((r) => {
      const key = `${r.product.id}:${r.batch?.id ?? ''}`;
      const entry = wanted.get(key) ?? {
        productId: r.product.id,
        batchId: r.batch?.id ?? null,
        total: 0,
      };
      entry.total += r.baseQuantity;
      wanted.set(key, entry);
    });
    const short = new Set<string>();
    const entries = [...wanted];
    const balances = await all(
      entries.map(
        ([, w]) =>
          () =>
            this.balances.find(scope, {
              locationId: location.id,
              productId: w.productId,
              batchId: w.batchId,
            }),
      ),
    );
    entries.forEach(([key, w], index) => {
      if ((balances[index]?.available ?? 0) < w.total) short.add(key);
    });
    ready.forEach((r, index) => {
      if (short.has(`${r.product.id}:${r.batch?.id ?? ''}`)) {
        issues.push({ line: index, code: 'INSUFFICIENT_STOCK' });
      }
    });
    if (issues.length > 0) throw linesInvalid(SALE_INVALID, issues);

    const taxes = ready.map((r) => taxOfProduct(r.product, classes));
    const priced = priceSale(
      ready.map((r, index) => ({
        gross: input.lines[index]!.quantity * r.level.price!,
        lineDiscount: input.lines[index]!.discount ?? 0,
        taxRate: taxes[index]!.rate,
      })),
      input.saleDiscount,
      settings.pricesIncludeTax,
      settings.taxRounding,
    );
    if (!priced.ok) throw linesInvalid(SALE_INVALID, priced.issues);

    const lines = ready.map((r, index): SaleLine => ({
      id: '',
      productId: r.product.id,
      sku: r.product.sku,
      productName: r.product.name,
      barcode: r.level.barcode,
      packagingId: r.level.id,
      unitId: r.level.unitId,
      factor: r.level.factor,
      basePackagingId: r.base.id,
      baseUnitId: r.base.unitId,
      tracksBatches: r.product.tracksBatches,
      quantity: input.lines[index]!.quantity,
      baseQuantity: r.baseQuantity,
      unitPrice: r.level.price!,
      gross: priced.lines[index]!.gross,
      lineDiscount: priced.lines[index]!.lineDiscount,
      saleDiscount: priced.lines[index]!.saleDiscount,
      taxClassId: taxes[index]!.taxClassId,
      taxRate: taxes[index]!.rate,
      tax: priced.lines[index]!.tax,
      total: priced.lines[index]!.total,
      batchId: r.batch?.id ?? null,
      batchNumber: r.batch?.batchNumber ?? null,
      expiryDate: r.batch?.expiryDate ?? null,
      cost: r.batch?.cost ?? null,
      returned: 0,
      returnedValue: 0,
    }));
    return { currency: settings.currency, lines, totals: priced.totals };
  }
}

export const changeOf = (sale: Sale) => ({
  status: sale.status,
  lines: sale.lines,
  returnedAmount: sale.returnedAmount,
  paidAmount: sale.paidAmount,
  paymentStatus: sale.paymentStatus,
  payments: sale.payments,
  history: sale.history,
  cancelReason: sale.cancelReason,
});

function checkShape(input: SaleInput) {
  if (input.lines.length < 1 || input.lines.length > MAX_DOCUMENT_LINES) {
    throw linesInvalid(SALE_INVALID, [{ line: -1, code: 'LINE_COUNT' }]);
  }
  if (!isAmount(input.saleDiscount)) {
    throw linesInvalid(SALE_INVALID, [{ line: -1, code: 'SALE_DISCOUNT_INVALID' }]);
  }
  if (input.lines.some((l) => l.discount !== undefined && !isAmount(l.discount))) {
    throw linesInvalid(
      SALE_INVALID,
      input.lines.flatMap((l, line) =>
        l.discount !== undefined && !isAmount(l.discount)
          ? [{ line, code: 'DISCOUNT_INVALID' }]
          : [],
      ),
    );
  }
}

/** The ledger's stock error, with its lines in the same form as the other line problems. */
function shortOfStock(error: unknown): unknown {
  if (!(error instanceof DomainError) || error.code !== 'INSUFFICIENT_STOCK') return error;
  const lines = (error.details as { lines?: number[] } | undefined)?.lines ?? [];
  return new DomainError(
    'conflict',
    'INSUFFICIENT_STOCK',
    'Not enough stock',
    lines.map((line) => ({ line, code: 'INSUFFICIENT_STOCK' })),
  );
}
