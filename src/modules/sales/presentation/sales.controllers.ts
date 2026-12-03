import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CurrentTenant,
  CurrentUser,
  ReqMeta,
  RequireLocationPermission,
  type RequestMeta,
} from '../../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../../common/decorators/api-envelope.decorator';
import { IdPipe } from '../../../common/pipes/object-id.pipe';
import type { AuthContext } from '../../../common/types/authenticated-request';
import { toTenantActor } from '../../../common/utils/request-actor';
import { toPage } from '../../../common/utils/to-page';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { maySeeCosts } from '../../catalog/application/product.service';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import { CustomerService } from '../application/customer.service';
import { PosService } from '../application/pos.service';
import { SaleReturnService, returnableOf } from '../application/sale-return.service';
import { SaleService, type SalePreview } from '../application/sale.service';
import {
  balanceOf,
  type Customer,
  type Sale,
  type SaleLine,
  type SaleReturn,
} from '../domain/sales';
import {
  AddPaymentDto,
  CancelSaleDto,
  CreateCustomerDto,
  CustomerDto,
  CustomerPageQueryDto,
  CustomerStatusInputDto,
  PosBatchDto,
  PosLocationQueryDto,
  PosLookupDto,
  PosLookupQueryDto,
  PosProductDto,
  PosQueryDto,
  SaleDto,
  SaleInputDto,
  SaleLineDto,
  SalePageQueryDto,
  SalePreviewDto,
  SaleReturnDto,
  SaleReturnInputDto,
  SaleReturnPageQueryDto,
  SalesSummaryDto,
  SalesSummaryQueryDto,
  UpdateCustomerDto,
} from './sales.dto';

type Names = ReadonlyMap<string, string>;

/** Display names of the users named in documents. */
class UserNames {
  constructor(private readonly users: UserRepository) {}

  async of(ids: readonly string[]): Promise<Names> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const users = await this.users.findByIds(unique);
    return new Map(users.map((u) => [u.id, u.displayName]));
  }
}

const customerDto = (c: Customer): CustomerDto => ({ ...c });

/** Batch costs are left out entirely for callers who may not see costs; prices stay. */
const lineDto = (l: SaleLine, costs: boolean): SaleLineDto => ({
  id: l.id,
  productId: l.productId,
  sku: l.sku,
  productName: l.productName,
  barcode: l.barcode,
  packagingId: l.packagingId,
  unitId: l.unitId,
  factor: l.factor,
  baseUnitId: l.baseUnitId,
  tracksBatches: l.tracksBatches,
  quantity: l.quantity,
  baseQuantity: l.baseQuantity,
  unitPrice: l.unitPrice,
  gross: l.gross,
  lineDiscount: l.lineDiscount,
  saleDiscount: l.saleDiscount,
  taxRate: l.taxRate,
  tax: l.tax,
  total: l.total,
  batchId: l.batchId,
  batchNumber: l.batchNumber,
  expiryDate: l.expiryDate,
  returned: l.returned,
  returnable: returnableOf(l),
  returnedValue: l.returnedValue,
  ...(costs && { cost: l.cost ? { ...l.cost } : null }),
});

export function saleDto(s: Sale, names: Names, costs: boolean): SaleDto {
  return {
    id: s.id,
    number: s.number,
    status: s.status,
    locationId: s.locationId,
    location: { ...s.location },
    customerId: s.customerId,
    customer: s.customer ? { ...s.customer } : null,
    saleDate: s.saleDate,
    currency: s.currency,
    pricesIncludeTax: s.pricesIncludeTax,
    lines: s.lines.map((l) => lineDto(l, costs)),
    subtotal: s.subtotal,
    discount: s.discount,
    saleDiscount: s.saleDiscount,
    tax: s.tax,
    total: s.total,
    returnedAmount: s.returnedAmount,
    paidAmount: s.paidAmount,
    remainingAmount: balanceOf(s),
    paymentStatus: s.paymentStatus,
    payments: s.payments.map((p) => ({ ...p, recordedByName: names.get(p.recordedBy) ?? null })),
    note: s.note,
    history: s.history.map((e) => ({ ...e, byName: names.get(e.by) ?? null })),
    cancelReason: s.cancelReason,
    version: s.version,
    postedBy: s.postedBy,
    postedByName: names.get(s.postedBy) ?? null,
    postedAt: s.postedAt,
    costsVisible: costs,
  };
}

export const previewDto = (p: SalePreview, costs: boolean): SalePreviewDto => ({
  currency: p.currency,
  pricesIncludeTax: p.pricesIncludeTax,
  lines: p.lines.map((l) => lineDto(l, costs)),
  subtotal: p.subtotal,
  discount: p.discount,
  saleDiscount: p.saleDiscount,
  tax: p.tax,
  total: p.total,
});

export const returnDto = (r: SaleReturn, names: Names): SaleReturnDto => ({
  id: r.id,
  number: r.number,
  saleId: r.saleId,
  saleNumber: r.saleNumber,
  locationId: r.locationId,
  customerId: r.customerId,
  customer: r.customer ? { ...r.customer } : null,
  returnDate: r.returnDate,
  reason: r.reason,
  note: r.note,
  currency: r.currency,
  lines: r.lines.map((l) => ({
    id: l.id,
    saleLineId: l.saleLineId,
    productId: l.productId,
    sku: l.sku,
    productName: l.productName,
    baseUnitId: l.baseUnitId,
    batchId: l.batchId,
    batchNumber: l.batchNumber,
    expiryDate: l.expiryDate,
    quantity: l.quantity,
    condition: l.condition,
    value: l.value,
  })),
  totalValue: r.totalValue,
  refundAmount: r.refundAmount,
  refundMethod: r.refundMethod,
  refundReference: r.refundReference,
  postedBy: r.postedBy,
  postedByName: names.get(r.postedBy) ?? null,
  postedAt: r.postedAt,
});

const userIdsOf = (s: Sale) => [
  s.postedBy,
  ...s.payments.map((p) => p.recordedBy),
  ...s.history.map((e) => e.by),
];

@ApiTags('sales')
@Controller('tenant/customers')
export class CustomersController {
  constructor(private readonly customers: CustomerService) {}

  @RequireLocationPermission(PERMISSION.customersRead)
  @Get()
  @ApiEnvelope(CustomerDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: CustomerPageQueryDto) {
    const { page, limit, sortBy, sortOrder, ...filter } = query;
    const found = await this.customers.page(
      access.scope,
      { page, limit, sortBy, sortOrder },
      filter,
    );
    return toPage(found, customerDto);
  }

  @RequireLocationPermission(PERMISSION.customersRead)
  @Get(':id')
  @ApiEnvelope(CustomerDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return customerDto(await this.customers.get(access.scope, id));
  }

  @RequireLocationPermission(PERMISSION.customersManage)
  @Post()
  @ApiEnvelope(CustomerDto, 'object', 201)
  async create(
    @Body() body: CreateCustomerDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return customerDto(await this.customers.create(toTenantActor(auth, meta), { ...body }));
  }

  @RequireLocationPermission(PERMISSION.customersManage)
  @Put(':id')
  @ApiEnvelope(CustomerDto)
  async update(
    @Param('id', IdPipe) id: string,
    @Body() body: UpdateCustomerDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const { expectedVersion, ...details } = body;
    const actor = toTenantActor(auth, meta);
    return customerDto(await this.customers.update(actor, id, expectedVersion, details));
  }

  /** Customers are deactivated, never deleted: their sales keep a copy of them. */
  @RequireLocationPermission(PERMISSION.customersManage)
  @Post(':id/status')
  @ApiEnvelope(CustomerDto)
  async status(
    @Param('id', IdPipe) id: string,
    @Body() body: CustomerStatusInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    return customerDto(await this.customers.setStatus(actor, id, body.status));
  }
}

@ApiTags('sales')
@Controller('tenant/pos')
export class PosController {
  constructor(private readonly pos: PosService) {}

  /** Active products with a selling price and their sellable stock at the location. */
  @RequireLocationPermission(PERMISSION.posAccess)
  @Get('products')
  @ApiEnvelope(PosProductDto, 'array')
  products(@CurrentTenant() access: TenantAccess, @Query() query: PosQueryDto) {
    return this.pos.search(access, query.locationId, query.q ?? '');
  }

  /** A scanned barcode or an exact SKU. */
  @RequireLocationPermission(PERMISSION.posAccess)
  @Get('lookup')
  @ApiEnvelope(PosLookupDto)
  lookup(@CurrentTenant() access: TenantAccess, @Query() query: PosLookupQueryDto) {
    return this.pos.lookup(access, query.locationId, query.code);
  }

  /** Batches with stock at the location, first expiry first; expired ones last and marked. */
  @RequireLocationPermission(PERMISSION.posAccess)
  @Get('products/:id/batches')
  @ApiEnvelope(PosBatchDto, 'array')
  batches(
    @CurrentTenant() access: TenantAccess,
    @Param('id', IdPipe) id: string,
    @Query() query: PosLocationQueryDto,
  ) {
    return this.pos.batchesOf(access, query.locationId, id);
  }
}

@ApiTags('sales')
@Controller('tenant/sales')
export class SalesController {
  private readonly names: UserNames;

  constructor(
    private readonly sales: SaleService,
    users: UserRepository,
  ) {
    this.names = new UserNames(users);
  }

  @RequireLocationPermission(PERMISSION.salesRead)
  @Get()
  @ApiEnvelope(SaleDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: SalePageQueryDto) {
    const { page, limit, sortBy, sortOrder, ...filter } = query;
    const found = await this.sales.page(access, { page, limit, sortBy, sortOrder }, filter);
    const names = await this.names.of(found.items.flatMap(userIdsOf));
    return toPage(found, (s) => saleDto(s, names, maySeeCosts(access)));
  }

  /** Daily totals and money by payment method, at the permitted locations. */
  @RequireLocationPermission(PERMISSION.salesRead)
  @Get('summary')
  @ApiEnvelope(SalesSummaryDto)
  summary(@CurrentTenant() access: TenantAccess, @Query() query: SalesSummaryQueryDto) {
    return this.sales.summary(access, { ...query });
  }

  /** Prices, taxes and stock checked as a checkout would, without saving anything. */
  @RequireLocationPermission(PERMISSION.salesCreate)
  @Post('preview')
  @ApiEnvelope(SalePreviewDto)
  async preview(
    @Body() body: SaleInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const preview = await this.sales.preview(actor, toInput(body));
    return previewDto(preview, maySeeCosts(actor.tenant));
  }

  @RequireLocationPermission(PERMISSION.salesRead)
  @Get(':id')
  @ApiEnvelope(SaleDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    const sale = await this.sales.get(access, id);
    return saleDto(sale, await this.names.of(userIdsOf(sale)), maySeeCosts(access));
  }

  /** Checkout. Needs `sales.create` at the location; discounts need `sales.discount` there. */
  @RequireLocationPermission(PERMISSION.salesCreate)
  @Post()
  @ApiEnvelope(SaleDto, 'object', 201)
  async create(
    @Body() body: SaleInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const sale = await this.sales.post(actor, toInput(body));
    return saleDto(sale, await this.names.of(userIdsOf(sale)), maySeeCosts(actor.tenant));
  }

  @RequireLocationPermission(PERMISSION.salesPaymentsManage)
  @Post(':id/payments')
  @ApiEnvelope(SaleDto)
  async pay(
    @Param('id', IdPipe) id: string,
    @Body() body: AddPaymentDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const { expectedVersion, ...payment } = body;
    const sale = await this.sales.addPayment(actor, id, expectedVersion, payment);
    return saleDto(sale, await this.names.of(userIdsOf(sale)), maySeeCosts(actor.tenant));
  }

  @RequireLocationPermission(PERMISSION.salesCancel)
  @Post(':id/cancel')
  @ApiEnvelope(SaleDto)
  async cancel(
    @Param('id', IdPipe) id: string,
    @Body() body: CancelSaleDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const sale = await this.sales.cancel(actor, id, { ...body });
    return saleDto(sale, await this.names.of(userIdsOf(sale)), maySeeCosts(actor.tenant));
  }
}

const toInput = (body: SaleInputDto) => ({
  ...body,
  lines: body.lines.map((l) => ({ ...l })),
  payments: body.payments.map((p) => ({ ...p })),
});

@ApiTags('sales')
@Controller('tenant/sale-returns')
export class SaleReturnsController {
  private readonly names: UserNames;

  constructor(
    private readonly returns: SaleReturnService,
    users: UserRepository,
  ) {
    this.names = new UserNames(users);
  }

  @RequireLocationPermission(PERMISSION.salesRead)
  @Get()
  @ApiEnvelope(SaleReturnDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: SaleReturnPageQueryDto) {
    const { page, limit, sortOrder, ...filter } = query;
    const found = await this.returns.page(
      access,
      { page, limit, sortOrder, sortBy: 'postedAt' },
      filter,
    );
    const names = await this.names.of(found.items.map((r) => r.postedBy));
    return toPage(found, (r) => returnDto(r, names));
  }

  @RequireLocationPermission(PERMISSION.salesRead)
  @Get(':id')
  @ApiEnvelope(SaleReturnDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    const found = await this.returns.get(access, id);
    return returnDto(found, await this.names.of([found.postedBy]));
  }

  /** Needs `sales.returns.manage` at the sale's location. */
  @RequireLocationPermission(PERMISSION.salesReturnsManage)
  @Post()
  @ApiEnvelope(SaleReturnDto, 'object', 201)
  async post(
    @Body() body: SaleReturnInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const created = await this.returns.post(actor, {
      ...body,
      lines: body.lines.map((l) => ({ ...l })),
      refund: body.refund ? { ...body.refund } : null,
    });
    return returnDto(created, await this.names.of([created.postedBy]));
  }
}
