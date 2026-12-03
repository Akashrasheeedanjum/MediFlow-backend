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
  invoiceKeyOf,
  type DocumentEvent,
  type GoodsReceipt,
  type GoodsReceiptFilter,
  type GoodsReceiptLine,
  type GoodsReceiptRepository,
  type InvoiceChange,
  type InvoiceFilter,
  type PurchaseOrder,
  type PurchaseOrderChange,
  type PurchaseOrderFilter,
  type PurchaseOrderRepository,
  type PurchaseReturn,
  type PurchaseReturnRepository,
  type ReturnFilter,
  type Supplier,
  type SupplierFilter,
  type SupplierInvoice,
  type SupplierInvoiceRepository,
  type SupplierRepository,
  type SupplierSort,
} from '../domain/procurement';
import {
  GOODS_RECEIPT_MODEL,
  PURCHASE_ORDER_MODEL,
  PURCHASE_RETURN_MODEL,
  SUPPLIER_INVOICE_MODEL,
  SUPPLIER_MODEL,
  type GoodsReceiptRecord,
  type PurchaseOrderRecord,
  type PurchaseReturnRecord,
  type SupplierInvoiceRecord,
  type SupplierRecord,
} from './procurement.schemas';

const hex = (value: Types.ObjectId) => value.toHexString();
const hexOrNull = (value: Types.ObjectId | null | undefined) => value?.toHexString() ?? null;
const newId = () => new Types.ObjectId();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const startsWith = (text: string) => ({ $regex: `^${escape(text.trim())}`, $options: 'i' });
const between = (field: string, from?: string, to?: string) =>
  from || to ? { [field]: { ...(from && { $gte: from }), ...(to && { $lte: to }) } } : {};
const nameKeyOf = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

const events = <S extends string>(rows: { status: S; by: Types.ObjectId; at: Date }[] = []) =>
  rows.map((e): DocumentEvent<S> => ({ status: e.status, by: hex(e.by), at: e.at }));
const eventRecords = <S extends string>(rows: readonly DocumentEvent<S>[]) =>
  rows.map((e) => ({ status: e.status, by: oid(e.by), at: e.at }));
const cost = (c: { amount: number; perQuantity: number }) => ({
  amount: c.amount,
  perQuantity: c.perQuantity,
});

// Suppliers

const toSupplier = (row: Stored<SupplierRecord>): Supplier => ({
  id: hex(row._id),
  code: row.code,
  name: row.name,
  contactPerson: row.contactPerson,
  phone: row.phone,
  email: row.email,
  address: row.address,
  city: row.city,
  taxNumber: row.taxNumber,
  paymentTermsDays: row.paymentTermsDays,
  notes: row.notes,
  status: row.status,
  version: row.version,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

@Injectable()
export class MongoSupplierRepository
  extends TenantScopedRepository<SupplierRecord>
  implements SupplierRepository
{
  constructor(@InjectModel(SUPPLIER_MODEL) model: Model<SupplierRecord>) {
    super(model);
  }

  async page(scope: TenantScope, query: PageQuery<SupplierSort>, filter: SupplierFilter) {
    const q = filter.q?.trim();
    const contains = q ? { $regex: escape(q), $options: 'i' } : null;
    const where = {
      ...(filter.status && { status: filter.status }),
      ...(filter.city && { city: { $regex: `^${escape(filter.city.trim())}$`, $options: 'i' } }),
      ...(contains && {
        $or: [
          { name: contains },
          { code: contains },
          { contactPerson: contains },
          { phone: contains },
        ],
      }),
    };
    const sort = { ...query, sortBy: query.sortBy === 'name' ? 'nameKey' : query.sortBy };
    const page = await this.pageIn(scope, where, sort);
    return { ...page, items: page.items.map(toSupplier) };
  }

  async findById(scope: TenantScope, id: string) {
    const row = await this.findOneIn(scope, { _id: oid(id) });
    return row ? toSupplier(row) : null;
  }

  async findByIds(scope: TenantScope, ids: readonly string[]) {
    if (ids.length === 0) return [];
    return (await this.findIn(scope, { _id: { $in: ids.map(oid) } })).map(toSupplier);
  }

  async create(scope: TenantScope, input: Parameters<SupplierRepository['create']>[1]) {
    try {
      const row = await this.insertIn(scope, {
        ...input,
        nameKey: nameKeyOf(input.name),
        version: 1,
        lastReferencedAt: null,
      });
      return toSupplier(row);
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw conflict('SUPPLIER_CODE_TAKEN', 'Another supplier has this code');
      }
      throw error;
    }
  }

  async update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    change: Parameters<SupplierRepository['update']>[3],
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
    return row ? toSupplier(row) : null;
  }

  async touch(scope: TenantScope, id: string) {
    return (
      (await this.updateOneIn(scope, { _id: oid(id) }, { lastReferencedAt: new Date() })) !== null
    );
  }

  delete(scope: TenantScope, id: string) {
    return this.deleteOneIn(scope, { _id: oid(id) });
  }
}

// Purchase orders

const toOrder = (row: Stored<PurchaseOrderRecord>): PurchaseOrder => ({
  id: hex(row._id),
  number: row.number,
  status: row.status,
  supplierId: hex(row.supplierId),
  supplier: { code: row.supplier.code, name: row.supplier.name },
  locationId: hex(row.locationId),
  orderDate: row.orderDate,
  expectedDate: row.expectedDate ?? null,
  currency: row.currency,
  note: row.note,
  lines: row.lines.map((l) => ({
    id: hex(l._id),
    productId: hex(l.productId),
    sku: l.sku,
    productName: l.productName,
    tracksBatches: l.tracksBatches,
    packagingId: hex(l.packagingId),
    unitId: hex(l.unitId),
    factor: l.factor,
    basePackagingId: hex(l.basePackagingId),
    baseUnitId: hex(l.baseUnitId),
    quantity: l.quantity,
    baseQuantity: l.baseQuantity,
    unitCost: l.unitCost,
    taxRate: l.taxRate,
    gross: l.gross,
    discount: l.discount,
    net: l.net,
    tax: l.tax,
    total: l.total,
    received: l.received,
  })),
  totals: {
    subtotal: row.totals.subtotal,
    discount: row.totals.discount,
    tax: row.totals.tax,
    total: row.totals.total,
  },
  history: events(row.history),
  cancelReason: row.cancelReason ?? null,
  clientRequestId: row.clientRequestId ?? null,
  version: row.version,
  createdBy: hex(row.createdBy),
  createdAt: row.createdAt,
  submittedAt: row.submittedAt ?? null,
  closedAt: row.closedAt ?? null,
});

const orderRecord = (change: Partial<PurchaseOrderChange>) => ({
  ...change,
  ...(change.supplierId && { supplierId: oid(change.supplierId) }),
  ...(change.locationId && { locationId: oid(change.locationId) }),
  ...(change.lines && {
    lines: change.lines.map(({ id, ...l }) => ({
      ...l,
      _id: id ? oid(id) : newId(),
      productId: oid(l.productId),
      packagingId: oid(l.packagingId),
      unitId: oid(l.unitId),
      basePackagingId: oid(l.basePackagingId),
      baseUnitId: oid(l.baseUnitId),
    })),
  }),
  ...(change.history && { history: eventRecords(change.history) }),
});

@Injectable()
export class MongoPurchaseOrderRepository
  extends TenantScopedRepository<PurchaseOrderRecord>
  implements PurchaseOrderRepository
{
  constructor(@InjectModel(PURCHASE_ORDER_MODEL) model: Model<PurchaseOrderRecord>) {
    super(model);
  }

  async page(
    scope: LocationScope,
    query: PageQuery<'createdAt' | 'orderDate'>,
    filter: PurchaseOrderFilter,
  ) {
    const where = {
      ...atLocations(scope, filter.locationId),
      ...(filter.supplierId && { supplierId: oid(filter.supplierId) }),
      ...(filter.status && { status: filter.status }),
      ...(filter.number && { number: startsWith(filter.number) }),
      ...between('orderDate', filter.from, filter.to),
    };
    const page = await this.pageIn(scope.tenant, where, query);
    return { ...page, items: page.items.map(toOrder) };
  }

  async findById(scope: LocationScope, id: string) {
    const row = await this.findOneIn(scope.tenant, { _id: oid(id), ...atLocations(scope) });
    return row ? toOrder(row) : null;
  }

  async findByRequest(scope: TenantScope, clientRequestId: string) {
    const row = await this.findOneIn(scope, { clientRequestId });
    return row ? toOrder(row) : null;
  }

  async create(scope: TenantScope, input: Parameters<PurchaseOrderRepository['create']>[1]) {
    const values = {
      ...orderRecord(input),
      createdBy: oid(input.createdBy),
      cancelReason: null,
      submittedAt: null,
      closedAt: null,
      version: 1,
    };
    try {
      return toOrder(await this.insertIn(scope, values));
    } catch (error) {
      return retryOnDuplicate(error);
    }
  }

  async update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    change: PurchaseOrderChange,
  ) {
    const row = await this.updateOneIn(
      scope,
      { _id: oid(id), version: expectedVersion },
      { ...orderRecord(change), version: expectedVersion + 1 },
    );
    return row ? toOrder(row) : null;
  }

  countForSupplier(scope: TenantScope, supplierId: string) {
    return this.countIn(scope, { supplierId: oid(supplierId) });
  }
}

// Goods received notes

const toReceipt = (row: Stored<GoodsReceiptRecord>): GoodsReceipt => ({
  id: hex(row._id),
  number: row.number,
  status: row.status,
  purchaseOrderId: hex(row.purchaseOrderId),
  purchaseOrderNumber: row.purchaseOrderNumber,
  supplierId: hex(row.supplierId),
  supplier: { code: row.supplier.code, name: row.supplier.name },
  locationId: hex(row.locationId),
  receivedDate: row.receivedDate,
  supplierReference: row.supplierReference,
  note: row.note,
  currency: row.currency,
  lines: row.lines.map((l) => ({
    id: hex(l._id),
    purchaseOrderLineId: hex(l.purchaseOrderLineId),
    productId: hex(l.productId),
    sku: l.sku,
    productName: l.productName,
    packagingId: hex(l.packagingId),
    unitId: hex(l.unitId),
    factor: l.factor,
    basePackagingId: hex(l.basePackagingId),
    baseUnitId: hex(l.baseUnitId),
    quantity: l.quantity,
    baseQuantity: l.baseQuantity,
    batchId: hexOrNull(l.batchId),
    batchNumber: l.batchNumber ?? null,
    expiryDate: l.expiryDate ?? null,
    manufacturingDate: l.manufacturingDate ?? null,
    cost: cost(l.cost),
    value: l.value,
    invoiced: l.invoiced,
    returned: l.returned,
  })),
  totalValue: row.totalValue,
  clientRequestId: row.clientRequestId ?? null,
  version: row.version,
  postedBy: hex(row.postedBy),
  postedAt: row.postedAt,
});

const receiptLineRecords = (lines: readonly GoodsReceiptLine[]) =>
  lines.map((l) => ({
    _id: l.id ? oid(l.id) : newId(),
    purchaseOrderLineId: oid(l.purchaseOrderLineId),
    productId: oid(l.productId),
    sku: l.sku,
    productName: l.productName,
    packagingId: oid(l.packagingId),
    unitId: oid(l.unitId),
    factor: l.factor,
    basePackagingId: oid(l.basePackagingId),
    baseUnitId: oid(l.baseUnitId),
    quantity: l.quantity,
    baseQuantity: l.baseQuantity,
    batchId: l.batchId ? oid(l.batchId) : null,
    batchNumber: l.batchNumber,
    expiryDate: l.expiryDate,
    manufacturingDate: l.manufacturingDate,
    cost: cost(l.cost),
    value: l.value,
    invoiced: l.invoiced,
    returned: l.returned,
  }));

@Injectable()
export class MongoGoodsReceiptRepository
  extends TenantScopedRepository<GoodsReceiptRecord>
  implements GoodsReceiptRepository
{
  constructor(@InjectModel(GOODS_RECEIPT_MODEL) model: Model<GoodsReceiptRecord>) {
    super(model);
  }

  async page(scope: LocationScope, query: PageQuery<'postedAt'>, filter: GoodsReceiptFilter) {
    const where = {
      ...atLocations(scope, filter.locationId),
      ...(filter.supplierId && { supplierId: oid(filter.supplierId) }),
      ...(filter.purchaseOrderId && { purchaseOrderId: oid(filter.purchaseOrderId) }),
      ...(filter.number && { number: startsWith(filter.number) }),
      ...between('receivedDate', filter.from, filter.to),
    };
    const page = await this.pageIn(scope.tenant, where, query);
    return { ...page, items: page.items.map(toReceipt) };
  }

  async findById(scope: LocationScope, id: string) {
    const row = await this.findOneIn(scope.tenant, { _id: oid(id), ...atLocations(scope) });
    return row ? toReceipt(row) : null;
  }

  async findByIds(scope: TenantScope, ids: readonly string[]) {
    if (ids.length === 0) return [];
    return (await this.findIn(scope, { _id: { $in: ids.map(oid) } })).map(toReceipt);
  }

  async findByRequest(scope: TenantScope, clientRequestId: string) {
    const row = await this.findOneIn(scope, { clientRequestId });
    return row ? toReceipt(row) : null;
  }

  async create(scope: TenantScope, input: Parameters<GoodsReceiptRepository['create']>[1]) {
    const values = {
      ...input,
      status: 'posted',
      purchaseOrderId: oid(input.purchaseOrderId),
      supplierId: oid(input.supplierId),
      locationId: oid(input.locationId),
      lines: receiptLineRecords(input.lines),
      postedBy: oid(input.postedBy),
      postedAt: new Date(),
      version: 1,
    };
    try {
      return toReceipt(await this.insertIn(scope, values));
    } catch (error) {
      return retryOnDuplicate(error);
    }
  }

  async updateLines(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    lines: readonly GoodsReceiptLine[],
  ) {
    const row = await this.updateOneIn(
      scope,
      { _id: oid(id), version: expectedVersion },
      { lines: receiptLineRecords(lines), version: expectedVersion + 1 },
    );
    return row ? toReceipt(row) : null;
  }
}

// Supplier invoices

const toInvoice = (row: Stored<SupplierInvoiceRecord>): SupplierInvoice => ({
  id: hex(row._id),
  invoiceNumber: row.invoiceNumber,
  status: row.status,
  supplierId: hex(row.supplierId),
  supplier: { code: row.supplier.code, name: row.supplier.name },
  purchaseOrderId: hex(row.purchaseOrderId),
  purchaseOrderNumber: row.purchaseOrderNumber,
  locationId: hex(row.locationId),
  goodsReceiptIds: (row.goodsReceiptIds ?? []).map(hex),
  invoiceDate: row.invoiceDate,
  dueDate: row.dueDate ?? null,
  currency: row.currency,
  note: row.note,
  lines: row.lines.map((l) => ({
    id: hex(l._id),
    goodsReceiptId: hex(l.goodsReceiptId),
    goodsReceiptNumber: l.goodsReceiptNumber,
    goodsReceiptLineId: hex(l.goodsReceiptLineId),
    productId: hex(l.productId),
    sku: l.sku,
    productName: l.productName,
    baseUnitId: hex(l.baseUnitId),
    batchNumber: l.batchNumber ?? null,
    quantity: l.quantity,
    amount: l.amount,
    tax: l.tax,
    expectedAmount: l.expectedAmount,
  })),
  subtotal: row.subtotal,
  discount: row.discount,
  tax: row.tax,
  total: row.total,
  paidAmount: row.paidAmount ?? 0,
  history: events(row.history),
  cancelReason: row.cancelReason ?? null,
  clientRequestId: row.clientRequestId ?? null,
  version: row.version,
  createdBy: hex(row.createdBy),
  createdAt: row.createdAt,
  postedAt: row.postedAt ?? null,
});

const invoiceRecord = (change: Partial<InvoiceChange>) => ({
  ...change,
  ...(change.invoiceNumber !== undefined && {
    invoiceNumber: change.invoiceNumber.trim(),
    invoiceKey: invoiceKeyOf(change.invoiceNumber),
  }),
  ...(change.goodsReceiptIds && { goodsReceiptIds: change.goodsReceiptIds.map(oid) }),
  ...(change.lines && {
    lines: change.lines.map((l) => ({
      _id: l.id ? oid(l.id) : newId(),
      goodsReceiptId: oid(l.goodsReceiptId),
      goodsReceiptNumber: l.goodsReceiptNumber,
      goodsReceiptLineId: oid(l.goodsReceiptLineId),
      productId: oid(l.productId),
      sku: l.sku,
      productName: l.productName,
      baseUnitId: oid(l.baseUnitId),
      batchNumber: l.batchNumber,
      quantity: l.quantity,
      amount: l.amount,
      tax: l.tax,
      expectedAmount: l.expectedAmount,
    })),
  }),
  ...(change.history && { history: eventRecords(change.history) }),
});

const invoiceTaken = (error: unknown) =>
  isDuplicateKey(error) &&
  Boolean((error as { keyPattern?: Record<string, unknown> }).keyPattern?.activeKey);

const numberTaken = () =>
  conflict('INVOICE_NUMBER_TAKEN', 'This supplier already has an invoice with this number');

@Injectable()
export class MongoSupplierInvoiceRepository
  extends TenantScopedRepository<SupplierInvoiceRecord>
  implements SupplierInvoiceRepository
{
  constructor(@InjectModel(SUPPLIER_INVOICE_MODEL) model: Model<SupplierInvoiceRecord>) {
    super(model);
  }

  async page(
    scope: LocationScope,
    query: PageQuery<'invoiceDate' | 'createdAt'>,
    filter: InvoiceFilter,
  ) {
    const where = {
      ...atLocations(scope, filter.locationId),
      ...(filter.supplierId && { supplierId: oid(filter.supplierId) }),
      ...(filter.purchaseOrderId && { purchaseOrderId: oid(filter.purchaseOrderId) }),
      ...(filter.status && { status: filter.status }),
      ...(filter.number && { invoiceKey: startsWith(invoiceKeyOf(filter.number)) }),
      ...between('invoiceDate', filter.from, filter.to),
    };
    const page = await this.pageIn(scope.tenant, where, query);
    return { ...page, items: page.items.map(toInvoice) };
  }

  async findById(scope: LocationScope, id: string) {
    const row = await this.findOneIn(scope.tenant, { _id: oid(id), ...atLocations(scope) });
    return row ? toInvoice(row) : null;
  }

  async findByRequest(scope: TenantScope, clientRequestId: string) {
    const row = await this.findOneIn(scope, { clientRequestId });
    return row ? toInvoice(row) : null;
  }

  async create(scope: TenantScope, input: Parameters<SupplierInvoiceRepository['create']>[1]) {
    const record = invoiceRecord(input);
    const values = {
      ...record,
      activeKey: input.status === 'cancelled' ? null : record.invoiceKey,
      supplierId: oid(input.supplierId),
      purchaseOrderId: oid(input.purchaseOrderId),
      locationId: oid(input.locationId),
      createdBy: oid(input.createdBy),
      paidAmount: 0,
      cancelReason: null,
      postedAt: null,
      version: 1,
    };
    try {
      return toInvoice(await this.insertIn(scope, values));
    } catch (error) {
      if (invoiceTaken(error)) throw numberTaken();
      return retryOnDuplicate(error);
    }
  }

  async update(scope: TenantScope, id: string, expectedVersion: number, change: InvoiceChange) {
    const record = invoiceRecord(change);
    try {
      const row = await this.updateOneIn(
        scope,
        { _id: oid(id), version: expectedVersion },
        {
          ...record,
          activeKey: change.status === 'cancelled' ? null : record.invoiceKey,
          version: expectedVersion + 1,
        },
      );
      return row ? toInvoice(row) : null;
    } catch (error) {
      if (invoiceTaken(error)) throw numberTaken();
      throw error;
    }
  }
}

// Purchase returns

const toReturn = (row: Stored<PurchaseReturnRecord>): PurchaseReturn => ({
  id: hex(row._id),
  number: row.number,
  status: row.status,
  supplierId: hex(row.supplierId),
  supplier: { code: row.supplier.code, name: row.supplier.name },
  goodsReceiptId: hex(row.goodsReceiptId),
  goodsReceiptNumber: row.goodsReceiptNumber,
  purchaseOrderId: hex(row.purchaseOrderId),
  purchaseOrderNumber: row.purchaseOrderNumber,
  locationId: hex(row.locationId),
  returnDate: row.returnDate,
  reason: row.reason,
  note: row.note,
  currency: row.currency,
  lines: row.lines.map((l) => ({
    id: hex(l._id),
    goodsReceiptLineId: hex(l.goodsReceiptLineId),
    productId: hex(l.productId),
    sku: l.sku,
    productName: l.productName,
    basePackagingId: hex(l.basePackagingId),
    baseUnitId: hex(l.baseUnitId),
    batchId: hexOrNull(l.batchId),
    batchNumber: l.batchNumber ?? null,
    expiryDate: l.expiryDate ?? null,
    quantity: l.quantity,
    cost: cost(l.cost),
    value: l.value,
  })),
  totalValue: row.totalValue,
  clientRequestId: row.clientRequestId ?? null,
  postedBy: hex(row.postedBy),
  postedAt: row.postedAt,
});

@Injectable()
export class MongoPurchaseReturnRepository
  extends TenantScopedRepository<PurchaseReturnRecord>
  implements PurchaseReturnRepository
{
  constructor(@InjectModel(PURCHASE_RETURN_MODEL) model: Model<PurchaseReturnRecord>) {
    super(model);
  }

  async page(scope: LocationScope, query: PageQuery<'postedAt'>, filter: ReturnFilter) {
    const where = {
      ...atLocations(scope, filter.locationId),
      ...(filter.supplierId && { supplierId: oid(filter.supplierId) }),
      ...(filter.goodsReceiptId && { goodsReceiptId: oid(filter.goodsReceiptId) }),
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

  async create(scope: TenantScope, input: Parameters<PurchaseReturnRepository['create']>[1]) {
    const values = {
      ...input,
      status: 'posted',
      supplierId: oid(input.supplierId),
      goodsReceiptId: oid(input.goodsReceiptId),
      purchaseOrderId: oid(input.purchaseOrderId),
      locationId: oid(input.locationId),
      lines: input.lines.map((l) => ({
        _id: newId(),
        goodsReceiptLineId: oid(l.goodsReceiptLineId),
        productId: oid(l.productId),
        sku: l.sku,
        productName: l.productName,
        basePackagingId: oid(l.basePackagingId),
        baseUnitId: oid(l.baseUnitId),
        batchId: l.batchId ? oid(l.batchId) : null,
        batchNumber: l.batchNumber,
        expiryDate: l.expiryDate,
        quantity: l.quantity,
        cost: cost(l.cost),
        value: l.value,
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
