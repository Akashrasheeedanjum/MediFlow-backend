import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CurrentTenant,
  CurrentUser,
  ReqMeta,
  RequireLocationPermission,
  RequireTenantPermission,
  type RequestMeta,
} from '../../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../../common/decorators/api-envelope.decorator';
import { StatusDto } from '../../../common/dto/envelope.dto';
import { IdPipe } from '../../../common/pipes/object-id.pipe';
import type { AuthContext } from '../../../common/types/authenticated-request';
import { toTenantActor } from '../../../common/utils/request-actor';
import { toPage } from '../../../common/utils/to-page';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { maySeeCosts } from '../../catalog/application/product.service';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import { GoodsReceiptService } from '../application/goods-receipt.service';
import { PurchaseOrderService } from '../application/purchase-order.service';
import { PurchaseReturnService } from '../application/purchase-return.service';
import { SupplierInvoiceService } from '../application/supplier-invoice.service';
import { SupplierService } from '../application/supplier.service';
import {
  remainingOf,
  type DocumentEvent,
  type GoodsReceipt,
  type PurchaseOrder,
  type PurchaseReturn,
  type Supplier,
  type SupplierInvoice,
} from '../domain/procurement';
import { invoiceableOf, returnableOf } from '../domain/rules';
import {
  CancelDocumentDto,
  CreateInvoiceDto,
  CreatePurchaseOrderDto,
  CreateSupplierDto,
  GrnDto,
  GrnInputDto,
  GrnPageQueryDto,
  InvoicePageQueryDto,
  PoPageQueryDto,
  PurchaseOrderDto,
  PurchaseReturnDto,
  PurchaseReturnInputDto,
  ReturnPageQueryDto,
  SupplierDto,
  SupplierInvoiceDto,
  SupplierPageQueryDto,
  SupplierStatusInputDto,
  UpdateInvoiceDto,
  UpdatePurchaseOrderDto,
  UpdateSupplierDto,
} from './procurement.dto';

type Names = ReadonlyMap<string, string>;
const OK = { status: 'ok' };

const supplierDto = (s: Supplier): SupplierDto => ({ ...s });

const eventsDto = <S extends string>(events: readonly DocumentEvent<S>[], names: Names) =>
  events.map((e) => ({ ...e, byName: names.get(e.by) ?? null }));

/** Purchase costs are left out entirely, not just emptied, for callers who may not see them. */
export function orderDto(order: PurchaseOrder, names: Names, costs: boolean): PurchaseOrderDto {
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    supplierId: order.supplierId,
    supplier: order.supplier,
    locationId: order.locationId,
    orderDate: order.orderDate,
    expectedDate: order.expectedDate,
    currency: order.currency,
    note: order.note,
    lines: order.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      sku: l.sku,
      productName: l.productName,
      tracksBatches: l.tracksBatches,
      packagingId: l.packagingId,
      unitId: l.unitId,
      factor: l.factor,
      basePackagingId: l.basePackagingId,
      baseUnitId: l.baseUnitId,
      quantity: l.quantity,
      baseQuantity: l.baseQuantity,
      received: l.received,
      remaining: order.status === 'cancelled' ? 0 : remainingOf(l),
      ...(costs && {
        unitCost: l.unitCost,
        taxRate: l.taxRate,
        gross: l.gross,
        discount: l.discount,
        net: l.net,
        tax: l.tax,
        total: l.total,
      }),
    })),
    ...(costs && { totals: { ...order.totals } }),
    history: eventsDto(order.history, names),
    cancelReason: order.cancelReason,
    version: order.version,
    createdBy: order.createdBy,
    createdAt: order.createdAt,
    submittedAt: order.submittedAt,
    closedAt: order.closedAt,
    costsVisible: costs,
  };
}

export function receiptDto(r: GoodsReceipt, names: Names, costs: boolean): GrnDto {
  return {
    id: r.id,
    number: r.number,
    purchaseOrderId: r.purchaseOrderId,
    purchaseOrderNumber: r.purchaseOrderNumber,
    supplierId: r.supplierId,
    supplier: r.supplier,
    locationId: r.locationId,
    receivedDate: r.receivedDate,
    supplierReference: r.supplierReference,
    note: r.note,
    currency: r.currency,
    lines: r.lines.map((l) => ({
      id: l.id,
      purchaseOrderLineId: l.purchaseOrderLineId,
      productId: l.productId,
      sku: l.sku,
      productName: l.productName,
      packagingId: l.packagingId,
      unitId: l.unitId,
      factor: l.factor,
      baseUnitId: l.baseUnitId,
      quantity: l.quantity,
      baseQuantity: l.baseQuantity,
      batchId: l.batchId,
      batchNumber: l.batchNumber,
      expiryDate: l.expiryDate,
      manufacturingDate: l.manufacturingDate,
      invoiced: l.invoiced,
      returned: l.returned,
      returnable: returnableOf(l),
      invoiceable: invoiceableOf(l),
      ...(costs && { cost: { ...l.cost }, value: l.value }),
    })),
    ...(costs && { totalValue: r.totalValue }),
    postedBy: r.postedBy,
    postedByName: names.get(r.postedBy) ?? null,
    postedAt: r.postedAt,
    costsVisible: costs,
  };
}

export function invoiceDto(i: SupplierInvoice, names: Names, costs: boolean): SupplierInvoiceDto {
  return {
    id: i.id,
    invoiceNumber: i.invoiceNumber,
    status: i.status,
    paymentStatus:
      i.paidAmount <= 0 ? 'unpaid' : i.paidAmount < i.total ? 'partially_paid' : 'paid',
    supplierId: i.supplierId,
    supplier: i.supplier,
    purchaseOrderId: i.purchaseOrderId,
    purchaseOrderNumber: i.purchaseOrderNumber,
    locationId: i.locationId,
    goodsReceiptIds: [...i.goodsReceiptIds],
    invoiceDate: i.invoiceDate,
    dueDate: i.dueDate,
    currency: i.currency,
    note: i.note,
    lines: i.lines.map((l) => ({
      id: l.id,
      goodsReceiptId: l.goodsReceiptId,
      goodsReceiptNumber: l.goodsReceiptNumber,
      goodsReceiptLineId: l.goodsReceiptLineId,
      productId: l.productId,
      sku: l.sku,
      productName: l.productName,
      baseUnitId: l.baseUnitId,
      batchNumber: l.batchNumber,
      quantity: l.quantity,
      ...(costs && { amount: l.amount, tax: l.tax, expectedAmount: l.expectedAmount }),
    })),
    ...(costs && {
      subtotal: i.subtotal,
      discount: i.discount,
      tax: i.tax,
      total: i.total,
      paidAmount: i.paidAmount,
      remainingAmount: i.status === 'cancelled' ? 0 : i.total - i.paidAmount,
    }),
    history: eventsDto(i.history, names),
    cancelReason: i.cancelReason,
    version: i.version,
    createdAt: i.createdAt,
    postedAt: i.postedAt,
    costsVisible: costs,
  };
}

export function returnDto(r: PurchaseReturn, names: Names, costs: boolean): PurchaseReturnDto {
  return {
    id: r.id,
    number: r.number,
    supplierId: r.supplierId,
    supplier: r.supplier,
    goodsReceiptId: r.goodsReceiptId,
    goodsReceiptNumber: r.goodsReceiptNumber,
    purchaseOrderId: r.purchaseOrderId,
    purchaseOrderNumber: r.purchaseOrderNumber,
    locationId: r.locationId,
    returnDate: r.returnDate,
    reason: r.reason,
    note: r.note,
    currency: r.currency,
    lines: r.lines.map((l) => ({
      id: l.id,
      goodsReceiptLineId: l.goodsReceiptLineId,
      productId: l.productId,
      sku: l.sku,
      productName: l.productName,
      baseUnitId: l.baseUnitId,
      batchId: l.batchId,
      batchNumber: l.batchNumber,
      expiryDate: l.expiryDate,
      quantity: l.quantity,
      ...(costs && { cost: { ...l.cost }, value: l.value }),
    })),
    ...(costs && { totalValue: r.totalValue }),
    postedBy: r.postedBy,
    postedByName: names.get(r.postedBy) ?? null,
    postedAt: r.postedAt,
    costsVisible: costs,
  };
}

/** Display names of the users in documents' histories. */
class UserNames {
  constructor(private readonly users: UserRepository) {}

  async of(ids: readonly string[]): Promise<Names> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const users = await this.users.findByIds(unique);
    return new Map(users.map((u) => [u.id, u.displayName]));
  }
}

@ApiTags('procurement')
@Controller('tenant/suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SupplierService) {}

  @RequireLocationPermission(PERMISSION.suppliersRead)
  @Get()
  @ApiEnvelope(SupplierDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: SupplierPageQueryDto) {
    const { page, limit, sortBy, sortOrder, ...filter } = query;
    const found = await this.suppliers.page(
      access.scope,
      { page, limit, sortBy, sortOrder },
      filter,
    );
    return toPage(found, supplierDto);
  }

  @RequireLocationPermission(PERMISSION.suppliersRead)
  @Get(':id')
  @ApiEnvelope(SupplierDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return supplierDto(await this.suppliers.get(access.scope, id));
  }

  @RequireTenantPermission(PERMISSION.suppliersManage)
  @Post()
  @ApiEnvelope(SupplierDto, 'object', 201)
  async create(
    @Body() body: CreateSupplierDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return supplierDto(await this.suppliers.create(toTenantActor(auth, meta), { ...body }));
  }

  @RequireTenantPermission(PERMISSION.suppliersManage)
  @Put(':id')
  @ApiEnvelope(SupplierDto)
  async update(
    @Param('id', IdPipe) id: string,
    @Body() body: UpdateSupplierDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const { expectedVersion, ...details } = body;
    const actor = toTenantActor(auth, meta);
    return supplierDto(await this.suppliers.update(actor, id, expectedVersion, details));
  }

  @RequireTenantPermission(PERMISSION.suppliersManage)
  @Post(':id/status')
  @ApiEnvelope(SupplierDto)
  async status(
    @Param('id', IdPipe) id: string,
    @Body() body: SupplierStatusInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    return supplierDto(await this.suppliers.setStatus(actor, id, body.status));
  }

  /** Refused with SUPPLIER_IN_USE once the supplier has purchase documents. */
  @RequireTenantPermission(PERMISSION.suppliersManage)
  @Delete(':id')
  @ApiEnvelope(StatusDto)
  async delete(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StatusDto> {
    await this.suppliers.delete(toTenantActor(auth, meta), id);
    return OK;
  }
}

@ApiTags('procurement')
@Controller('tenant/purchase-orders')
export class PurchaseOrdersController {
  private readonly names: UserNames;

  constructor(
    private readonly orders: PurchaseOrderService,
    users: UserRepository,
  ) {
    this.names = new UserNames(users);
  }

  @RequireLocationPermission(PERMISSION.procurementRead)
  @Get()
  @ApiEnvelope(PurchaseOrderDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: PoPageQueryDto) {
    const { page, limit, sortBy, sortOrder, ...filter } = query;
    const found = await this.orders.page(access, { page, limit, sortBy, sortOrder }, filter);
    const names = await this.names.of(found.items.flatMap((o) => o.history.map((e) => e.by)));
    return toPage(found, (o) => orderDto(o, names, maySeeCosts(access)));
  }

  @RequireLocationPermission(PERMISSION.procurementRead)
  @Get(':id')
  @ApiEnvelope(PurchaseOrderDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return this.dto(access, await this.orders.get(access, id));
  }

  /** Needs `purchase-orders.manage` at the receiving location and `catalog.costs.read`. */
  @RequireLocationPermission(PERMISSION.purchaseOrdersManage)
  @Post()
  @ApiEnvelope(PurchaseOrderDto, 'object', 201)
  async create(
    @Body() body: CreatePurchaseOrderDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const order = await this.orders.create(actor, {
      ...body,
      lines: body.lines.map((l) => ({ ...l })),
    });
    return this.dto(actor.tenant, order);
  }

  @RequireLocationPermission(PERMISSION.purchaseOrdersManage)
  @Put(':id')
  @ApiEnvelope(PurchaseOrderDto)
  async update(
    @Param('id', IdPipe) id: string,
    @Body() body: UpdatePurchaseOrderDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const { expectedVersion, ...input } = body;
    const actor = toTenantActor(auth, meta);
    const order = await this.orders.update(actor, id, expectedVersion, {
      ...input,
      lines: input.lines.map((l) => ({ ...l })),
    });
    return this.dto(actor.tenant, order);
  }

  @RequireLocationPermission(PERMISSION.purchaseOrdersManage)
  @Post(':id/submit')
  @ApiEnvelope(PurchaseOrderDto)
  async submit(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    return this.dto(actor.tenant, await this.orders.submit(actor, id));
  }

  @RequireLocationPermission(PERMISSION.purchaseOrdersManage)
  @Post(':id/cancel')
  @ApiEnvelope(PurchaseOrderDto)
  async cancel(
    @Param('id', IdPipe) id: string,
    @Body() body: CancelDocumentDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    return this.dto(actor.tenant, await this.orders.cancel(actor, id, body.reason));
  }

  private async dto(access: TenantAccess, order: PurchaseOrder) {
    const names = await this.names.of(order.history.map((e) => e.by));
    return orderDto(order, names, maySeeCosts(access));
  }
}

@ApiTags('procurement')
@Controller('tenant/goods-receipts')
export class GoodsReceiptsController {
  private readonly names: UserNames;

  constructor(
    private readonly receipts: GoodsReceiptService,
    users: UserRepository,
  ) {
    this.names = new UserNames(users);
  }

  @RequireLocationPermission(PERMISSION.procurementRead)
  @Get()
  @ApiEnvelope(GrnDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: GrnPageQueryDto) {
    const { page, limit, sortOrder, ...filter } = query;
    const found = await this.receipts.page(
      access,
      { page, limit, sortOrder, sortBy: 'postedAt' },
      filter,
    );
    const names = await this.names.of(found.items.map((r) => r.postedBy));
    return toPage(found, (r) => receiptDto(r, names, maySeeCosts(access)));
  }

  @RequireLocationPermission(PERMISSION.procurementRead)
  @Get(':id')
  @ApiEnvelope(GrnDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    const receipt = await this.receipts.get(access, id);
    return receiptDto(receipt, await this.names.of([receipt.postedBy]), maySeeCosts(access));
  }

  /** Needs `goods-receiving.manage` at the order's receiving location. */
  @RequireLocationPermission(PERMISSION.goodsReceivingManage)
  @Post()
  @ApiEnvelope(GrnDto, 'object', 201)
  async post(
    @Body() body: GrnInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const receipt = await this.receipts.post(actor, {
      ...body,
      lines: body.lines.map((l) => ({ ...l })),
    });
    return receiptDto(receipt, await this.names.of([receipt.postedBy]), maySeeCosts(actor.tenant));
  }
}

@ApiTags('procurement')
@Controller('tenant/supplier-invoices')
export class SupplierInvoicesController {
  private readonly names: UserNames;

  constructor(
    private readonly invoices: SupplierInvoiceService,
    users: UserRepository,
  ) {
    this.names = new UserNames(users);
  }

  @RequireLocationPermission(PERMISSION.supplierInvoicesRead)
  @Get()
  @ApiEnvelope(SupplierInvoiceDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: InvoicePageQueryDto) {
    const { page, limit, sortBy, sortOrder, ...filter } = query;
    const found = await this.invoices.page(access, { page, limit, sortBy, sortOrder }, filter);
    const names = await this.names.of(found.items.flatMap((i) => i.history.map((e) => e.by)));
    return toPage(found, (i) => invoiceDto(i, names, maySeeCosts(access)));
  }

  @RequireLocationPermission(PERMISSION.supplierInvoicesRead)
  @Get(':id')
  @ApiEnvelope(SupplierInvoiceDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return this.dto(access, await this.invoices.get(access, id));
  }

  @RequireLocationPermission(PERMISSION.supplierInvoicesManage)
  @Post()
  @ApiEnvelope(SupplierInvoiceDto, 'object', 201)
  async create(
    @Body() body: CreateInvoiceDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const invoice = await this.invoices.create(actor, {
      ...body,
      lines: body.lines.map((l) => ({ ...l })),
    });
    return this.dto(actor.tenant, invoice);
  }

  @RequireLocationPermission(PERMISSION.supplierInvoicesManage)
  @Put(':id')
  @ApiEnvelope(SupplierInvoiceDto)
  async update(
    @Param('id', IdPipe) id: string,
    @Body() body: UpdateInvoiceDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const { expectedVersion, ...input } = body;
    const actor = toTenantActor(auth, meta);
    const invoice = await this.invoices.update(actor, id, expectedVersion, {
      ...input,
      lines: input.lines.map((l) => ({ ...l })),
    });
    return this.dto(actor.tenant, invoice);
  }

  @RequireLocationPermission(PERMISSION.supplierInvoicesManage)
  @Post(':id/post')
  @ApiEnvelope(SupplierInvoiceDto)
  async post(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    return this.dto(actor.tenant, await this.invoices.post(actor, id));
  }

  @RequireLocationPermission(PERMISSION.supplierInvoicesManage)
  @Post(':id/cancel')
  @ApiEnvelope(SupplierInvoiceDto)
  async cancel(
    @Param('id', IdPipe) id: string,
    @Body() body: CancelDocumentDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    return this.dto(actor.tenant, await this.invoices.cancel(actor, id, body.reason));
  }

  private async dto(access: TenantAccess, invoice: SupplierInvoice) {
    const names = await this.names.of(invoice.history.map((e) => e.by));
    return invoiceDto(invoice, names, maySeeCosts(access));
  }
}

@ApiTags('procurement')
@Controller('tenant/purchase-returns')
export class PurchaseReturnsController {
  private readonly names: UserNames;

  constructor(
    private readonly returns: PurchaseReturnService,
    users: UserRepository,
  ) {
    this.names = new UserNames(users);
  }

  @RequireLocationPermission(PERMISSION.procurementRead)
  @Get()
  @ApiEnvelope(PurchaseReturnDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: ReturnPageQueryDto) {
    const { page, limit, sortOrder, ...filter } = query;
    const found = await this.returns.page(
      access,
      { page, limit, sortOrder, sortBy: 'postedAt' },
      filter,
    );
    const names = await this.names.of(found.items.map((r) => r.postedBy));
    return toPage(found, (r) => returnDto(r, names, maySeeCosts(access)));
  }

  @RequireLocationPermission(PERMISSION.procurementRead)
  @Get(':id')
  @ApiEnvelope(PurchaseReturnDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    const found = await this.returns.get(access, id);
    return returnDto(found, await this.names.of([found.postedBy]), maySeeCosts(access));
  }

  /** Needs `purchase-returns.manage` at the location that received the goods. */
  @RequireLocationPermission(PERMISSION.purchaseReturnsManage)
  @Post()
  @ApiEnvelope(PurchaseReturnDto, 'object', 201)
  async post(
    @Body() body: PurchaseReturnInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const created = await this.returns.post(actor, {
      ...body,
      lines: body.lines.map((l) => ({ ...l })),
    });
    return returnDto(created, await this.names.of([created.postedBy]), maySeeCosts(actor.tenant));
  }
}
