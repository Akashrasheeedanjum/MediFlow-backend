import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { conflict } from '../../../core/contracts/domain-error';
import type { PageQuery } from '../../../core/contracts/pagination';
import type { LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import {
  isDuplicateKey,
  oid,
  retryOnDuplicate,
} from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import { atLocations } from '../../inventory/infrastructure/mongo-stock.repositories';
import {
  PAYMENT_METHODS,
  type Customer,
  type CustomerFilter,
  type CustomerRepository,
  type CustomerSnapshot,
  type CustomerSort,
  type Payment,
  type PaymentMethod,
  type Sale,
  type SaleChange,
  type SaleFilter,
  type SaleLine,
  type SaleRepository,
  type SaleReturn,
  type SaleReturnFilter,
  type SaleReturnRepository,
  type SalesSummary,
} from '../domain/sales';
import {
  CUSTOMER_MODEL,
  SALE_MODEL,
  SALE_RETURN_MODEL,
  type CostRecord,
  type CustomerRecord,
  type CustomerSnapshotRecord,
  type PaymentRecord,
  type SaleRecord,
  type SaleReturnRecord,
} from './sales.schemas';

const hex = (value: Types.ObjectId) => value.toHexString();
const hexOrNull = (value: Types.ObjectId | null | undefined) => value?.toHexString() ?? null;
const oidOrNull = (value: string | null) => (value ? oid(value) : null);
const newId = () => new Types.ObjectId();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const startsWith = (text: string) => ({ $regex: `^${escape(text.trim())}`, $options: 'i' });
const contains = (text: string) => ({ $regex: escape(text.trim()), $options: 'i' });
const between = (field: string, from?: string, to?: string) =>
  from || to ? { [field]: { ...(from && { $gte: from }), ...(to && { $lte: to }) } } : {};
const nameKeyOf = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const cost = (c: CostRecord | null | undefined) =>
  c ? { amount: c.amount, perQuantity: c.perQuantity } : null;
const snapshot = (c: CustomerSnapshotRecord | null | undefined): CustomerSnapshot | null =>
  c
    ? {
        code: c.code,
        name: c.name,
        phone: c.phone ?? '',
        email: c.email ?? '',
        taxNumber: c.taxNumber ?? '',
      }
    : null;

// Customers

const toCustomer = (row: Stored<CustomerRecord>): Customer => ({
  id: hex(row._id),
  code: row.code,
  name: row.name,
  phone: row.phone,
  email: row.email,
  address: row.address,
  city: row.city,
  taxNumber: row.taxNumber,
  notes: row.notes,
  status: row.status,
  version: row.version,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

@Injectable()
export class MongoCustomerRepository
  extends TenantScopedRepository<CustomerRecord>
  implements CustomerRepository
{
  constructor(@InjectModel(CUSTOMER_MODEL) model: Model<CustomerRecord>) {
    super(model);
  }

  async page(scope: TenantScope, query: PageQuery<CustomerSort>, filter: CustomerFilter) {
    const q = filter.q?.trim();
    const where = {
      ...(filter.status && { status: filter.status }),
      ...(q && { $or: [{ name: contains(q) }, { code: contains(q) }, { phone: contains(q) }] }),
    };
    const sort = { ...query, sortBy: query.sortBy === 'name' ? 'nameKey' : query.sortBy };
    const page = await this.pageIn(scope, where, sort);
    return { ...page, items: page.items.map(toCustomer) };
  }

  async findById(scope: TenantScope, id: string) {
    const row = await this.findOneIn(scope, { _id: oid(id) });
    return row ? toCustomer(row) : null;
  }

  async create(scope: TenantScope, input: Parameters<CustomerRepository['create']>[1]) {
    try {
      const row = await this.insertIn(scope, {
        ...input,
        nameKey: nameKeyOf(input.name),
        version: 1,
        lastReferencedAt: null,
      });
      return toCustomer(row);
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw conflict('CUSTOMER_CODE_TAKEN', 'Another customer has this code');
      }
      throw error;
    }
  }

  async update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    change: Parameters<CustomerRepository['update']>[3],
  ) {
    const row = await this.updateOneIn(
      scope,
      { _id: oid(id), version: expectedVersion },
      {
        ...change,
        ...(change.name !== undefined && { nameKey: nameKeyOf(change.name) }),
        version: expectedVersion + 1,
      },
    );
    return row ? toCustomer(row) : null;
  }

  async touch(scope: TenantScope, id: string) {
    return (
      (await this.updateOneIn(scope, { _id: oid(id) }, { lastReferencedAt: new Date() })) !== null
    );
  }
}

// Sales

const toPayment = (p: PaymentRecord): Payment => ({
  id: hex(p._id),
  kind: p.kind,
  method: p.method,
  amount: p.amount,
  reference: p.reference ?? '',
  saleReturnId: hexOrNull(p.saleReturnId),
  recordedBy: hex(p.recordedBy),
  recordedAt: p.recordedAt,
});

const paymentRecords = (payments: readonly Payment[]) =>
  payments.map((p) => ({
    _id: p.id ? oid(p.id) : newId(),
    kind: p.kind,
    method: p.method,
    amount: p.amount,
    reference: p.reference,
    saleReturnId: oidOrNull(p.saleReturnId),
    recordedBy: oid(p.recordedBy),
    recordedAt: p.recordedAt,
  }));

const lineRecords = (lines: readonly SaleLine[]) =>
  lines.map(({ id, ...l }) => ({
    ...l,
    _id: id ? oid(id) : newId(),
    productId: oid(l.productId),
    packagingId: oid(l.packagingId),
    unitId: oid(l.unitId),
    basePackagingId: oid(l.basePackagingId),
    baseUnitId: oid(l.baseUnitId),
    taxClassId: oidOrNull(l.taxClassId),
    batchId: oidOrNull(l.batchId),
    cost: cost(l.cost),
  }));

const toSale = (row: Stored<SaleRecord>): Sale => ({
  id: hex(row._id),
  number: row.number,
  status: row.status,
  locationId: hex(row.locationId),
  location: {
    code: row.location.code,
    name: row.location.name,
    phone: row.location.phone ?? '',
    address: row.location.address ?? '',
    city: row.location.city ?? '',
  },
  customerId: hexOrNull(row.customerId),
  customer: snapshot(row.customer),
  saleDate: row.saleDate,
  currency: row.currency,
  pricesIncludeTax: row.pricesIncludeTax,
  taxRounding: row.taxRounding,
  lines: row.lines.map((l): SaleLine => ({
    id: hex(l._id),
    productId: hex(l.productId),
    sku: l.sku,
    productName: l.productName,
    barcode: l.barcode ?? null,
    packagingId: hex(l.packagingId),
    unitId: hex(l.unitId),
    factor: l.factor,
    basePackagingId: hex(l.basePackagingId),
    baseUnitId: hex(l.baseUnitId),
    tracksBatches: l.tracksBatches,
    quantity: l.quantity,
    baseQuantity: l.baseQuantity,
    unitPrice: l.unitPrice,
    gross: l.gross,
    lineDiscount: l.lineDiscount,
    saleDiscount: l.saleDiscount,
    taxClassId: hexOrNull(l.taxClassId),
    taxRate: l.taxRate,
    tax: l.tax,
    total: l.total,
    batchId: hexOrNull(l.batchId),
    batchNumber: l.batchNumber ?? null,
    expiryDate: l.expiryDate ?? null,
    cost: cost(l.cost),
    returned: l.returned,
    returnedValue: l.returnedValue,
  })),
  subtotal: row.subtotal,
  discount: row.discount,
  saleDiscount: row.saleDiscount,
  tax: row.tax,
  total: row.total,
  returnedAmount: row.returnedAmount,
  paidAmount: row.paidAmount,
  paymentStatus: row.paymentStatus,
  payments: (row.payments ?? []).map(toPayment),
  note: row.note,
  history: (row.history ?? []).map((e) => ({ status: e.status, by: hex(e.by), at: e.at })),
  cancelReason: row.cancelReason ?? null,
  clientRequestId: row.clientRequestId ?? null,
  version: row.version,
  createdBy: hex(row.createdBy),
  postedBy: hex(row.postedBy),
  postedAt: row.postedAt,
});

function saleWhere(scope: LocationScope, filter: SaleFilter) {
  const customer = filter.customer?.trim();
  return {
    ...atLocations(scope, filter.locationId),
    ...(filter.customerId && { customerId: oid(filter.customerId) }),
    ...(filter.cashierId && { postedBy: oid(filter.cashierId) }),
    ...(filter.status && { status: filter.status }),
    // Payment status means something for completed sales only.
    ...(filter.paymentStatus && { paymentStatus: filter.paymentStatus, status: 'completed' }),
    ...(filter.number && { number: startsWith(filter.number) }),
    ...(customer && {
      $or: [{ 'customer.name': contains(customer) }, { 'customer.phone': contains(customer) }],
    }),
    ...between('saleDate', filter.from, filter.to),
  };
}

interface SummaryRow {
  _id: null;
  sales: number;
  cancelled: number;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  returned: number;
  paid: number;
  outstanding: number;
}

@Injectable()
export class MongoSaleRepository
  extends TenantScopedRepository<SaleRecord>
  implements SaleRepository
{
  constructor(@InjectModel(SALE_MODEL) model: Model<SaleRecord>) {
    super(model);
  }

  async page(
    scope: LocationScope,
    query: PageQuery<'postedAt' | 'saleDate' | 'total'>,
    filter: SaleFilter,
  ) {
    const page = await this.pageIn(scope.tenant, saleWhere(scope, filter), query);
    return { ...page, items: page.items.map(toSale) };
  }

  async findById(scope: LocationScope, id: string) {
    const row = await this.findOneIn(scope.tenant, { _id: oid(id), ...atLocations(scope) });
    return row ? toSale(row) : null;
  }

  async findByRequest(scope: TenantScope, clientRequestId: string) {
    const row = await this.findOneIn(scope, { clientRequestId });
    return row ? toSale(row) : null;
  }

  async create(scope: TenantScope, input: Parameters<SaleRepository['create']>[1]) {
    const values = {
      ...input,
      locationId: oid(input.locationId),
      customerId: oidOrNull(input.customerId),
      lines: lineRecords(input.lines),
      payments: paymentRecords(input.payments),
      history: input.history.map((e) => ({ status: e.status, by: oid(e.by), at: e.at })),
      createdBy: oid(input.createdBy),
      postedBy: oid(input.postedBy),
      postedAt: new Date(),
      version: 1,
    };
    try {
      return toSale(await this.insertIn(scope, values));
    } catch (error) {
      return retryOnDuplicate(error);
    }
  }

  async update(scope: TenantScope, id: string, expectedVersion: number, change: SaleChange) {
    const row = await this.updateOneIn(
      scope,
      { _id: oid(id), version: expectedVersion },
      {
        status: change.status,
        lines: lineRecords(change.lines),
        returnedAmount: change.returnedAmount,
        paidAmount: change.paidAmount,
        paymentStatus: change.paymentStatus,
        payments: paymentRecords(change.payments),
        history: change.history.map((e) => ({ status: e.status, by: oid(e.by), at: e.at })),
        cancelReason: change.cancelReason,
        version: expectedVersion + 1,
      },
    );
    return row ? toSale(row) : null;
  }

  async summary(scope: LocationScope, filter: SaleFilter): Promise<SalesSummary> {
    const where = saleWhere(scope, { ...filter, status: undefined });
    const completed = { $eq: ['$status', 'completed'] };
    const onlyCompleted = (field: string) => ({ $sum: { $cond: [completed, field, 0] } });
    const [totals] = await this.aggregateIn<SummaryRow>(scope.tenant, where, [
      {
        $group: {
          _id: null,
          sales: { $sum: { $cond: [completed, 1, 0] } },
          cancelled: { $sum: { $cond: [completed, 0, 1] } },
          subtotal: onlyCompleted('$subtotal'),
          discount: onlyCompleted('$discount'),
          tax: onlyCompleted('$tax'),
          total: onlyCompleted('$total'),
          returned: onlyCompleted('$returnedAmount'),
          paid: onlyCompleted('$paidAmount'),
          outstanding: onlyCompleted({
            $max: [0, { $subtract: [{ $subtract: ['$total', '$returnedAmount'] }, '$paidAmount'] }],
          } as never),
        },
      },
    ]);
    const days = await this.aggregateIn<{
      _id: string;
      sales: number;
      total: number;
      returned: number;
    }>(scope.tenant, { ...where, status: 'completed' }, [
      {
        $group: {
          _id: '$saleDate',
          sales: { $sum: 1 },
          total: { $sum: '$total' },
          returned: { $sum: '$returnedAmount' },
        },
      },
      { $sort: { _id: -1 } },
      { $limit: 366 },
    ]);
    const methods = await this.aggregateIn<{
      _id: { method: PaymentMethod; kind: string };
      amount: number;
    }>(scope.tenant, where, [
      { $unwind: '$payments' },
      {
        $group: {
          _id: { method: '$payments.method', kind: '$payments.kind' },
          amount: { $sum: '$payments.amount' },
        },
      },
    ]);
    const sum = (method: PaymentMethod, kind: string) =>
      methods.find((m) => m._id.method === method && m._id.kind === kind)?.amount ?? 0;
    const t = totals ?? {
      sales: 0,
      cancelled: 0,
      subtotal: 0,
      discount: 0,
      tax: 0,
      total: 0,
      returned: 0,
      paid: 0,
      outstanding: 0,
    };
    return {
      sales: t.sales,
      cancelled: t.cancelled,
      subtotal: t.subtotal,
      discount: t.discount,
      tax: t.tax,
      total: t.total,
      returned: t.returned,
      net: t.total - t.returned,
      paid: t.paid,
      outstanding: t.outstanding,
      days: days.map((d) => ({
        date: d._id,
        sales: d.sales,
        total: d.total,
        returned: d.returned,
      })),
      payments: PAYMENT_METHODS.map((method) => ({
        method,
        payments: sum(method, 'payment'),
        refunds: sum(method, 'refund'),
      })),
    };
  }
}

// Sales returns

const toReturn = (row: Stored<SaleReturnRecord>): SaleReturn => ({
  id: hex(row._id),
  number: row.number,
  status: row.status,
  saleId: hex(row.saleId),
  saleNumber: row.saleNumber,
  locationId: hex(row.locationId),
  customerId: hexOrNull(row.customerId),
  customer: snapshot(row.customer),
  returnDate: row.returnDate,
  reason: row.reason,
  note: row.note,
  currency: row.currency,
  lines: row.lines.map((l) => ({
    id: hex(l._id),
    saleLineId: hex(l.saleLineId),
    productId: hex(l.productId),
    sku: l.sku,
    productName: l.productName,
    basePackagingId: hex(l.basePackagingId),
    baseUnitId: hex(l.baseUnitId),
    batchId: hexOrNull(l.batchId),
    batchNumber: l.batchNumber ?? null,
    expiryDate: l.expiryDate ?? null,
    quantity: l.quantity,
    condition: l.condition,
    value: l.value,
    cost: cost(l.cost),
  })),
  totalValue: row.totalValue,
  refundAmount: row.refundAmount,
  refundMethod: row.refundMethod ?? null,
  refundReference: row.refundReference ?? '',
  clientRequestId: row.clientRequestId ?? null,
  postedBy: hex(row.postedBy),
  postedAt: row.postedAt,
});

@Injectable()
export class MongoSaleReturnRepository
  extends TenantScopedRepository<SaleReturnRecord>
  implements SaleReturnRepository
{
  constructor(@InjectModel(SALE_RETURN_MODEL) model: Model<SaleReturnRecord>) {
    super(model);
  }

  async page(scope: LocationScope, query: PageQuery<'postedAt'>, filter: SaleReturnFilter) {
    const where = {
      ...atLocations(scope, filter.locationId),
      ...(filter.saleId && { saleId: oid(filter.saleId) }),
      ...(filter.customerId && { customerId: oid(filter.customerId) }),
      ...(filter.reason && { reason: filter.reason }),
      ...(filter.number && { number: startsWith(filter.number) }),
      ...between('returnDate', filter.from, filter.to),
    };
    const page = await this.pageIn(scope.tenant, where, query);
    return { ...page, items: page.items.map(toReturn) };
  }

  async findById(scope: LocationScope, id: string) {
    const row = await this.findOneIn(scope.tenant, { _id: oid(id), ...atLocations(scope) });
    return row ? toReturn(row) : null;
  }

  async findByRequest(scope: TenantScope, clientRequestId: string) {
    const row = await this.findOneIn(scope, { clientRequestId });
    return row ? toReturn(row) : null;
  }

  async create(scope: TenantScope, input: Parameters<SaleReturnRepository['create']>[1]) {
    const values = {
      ...input,
      status: 'posted',
      saleId: oid(input.saleId),
      locationId: oid(input.locationId),
      customerId: oidOrNull(input.customerId),
      lines: input.lines.map((l) => ({
        _id: newId(),
        saleLineId: oid(l.saleLineId),
        productId: oid(l.productId),
        sku: l.sku,
        productName: l.productName,
        basePackagingId: oid(l.basePackagingId),
        baseUnitId: oid(l.baseUnitId),
        batchId: oidOrNull(l.batchId),
        batchNumber: l.batchNumber,
        expiryDate: l.expiryDate,
        quantity: l.quantity,
        condition: l.condition,
        value: l.value,
        cost: cost(l.cost),
      })),
      postedBy: oid(input.postedBy),
      postedAt: new Date(),
    };
    try {
      return toReturn(await this.insertIn(scope, values));
    } catch (error) {
      return retryOnDuplicate(error);
    }
  }
}
