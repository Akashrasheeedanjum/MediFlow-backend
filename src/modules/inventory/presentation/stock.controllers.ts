import { Body, Controller, Get, Param, Post, Put, Query, Res } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  CurrentTenant,
  CurrentUser,
  ExpensiveRateLimited,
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
import {
  InventoryQueryService,
  type MovementView,
  type StockRow,
} from '../application/inventory-query.service';
import { InventoryReportService, type ReportFilter } from '../application/inventory-report.service';
import { StockAdjustmentService } from '../application/stock-adjustment.service';
import { StockTransferService } from '../application/stock-transfer.service';
import {
  ADJUSTMENT_REASON_KEYS,
  ADJUSTMENT_REASONS,
  type StockAdjustment,
} from '../domain/adjustment';
import { BOM, csvRow } from '../domain/csv';
import { outstanding, type StockTransfer } from '../domain/transfer';
import {
  AdjustmentDto,
  AdjustmentInputDto,
  AdjustmentPageQueryDto,
  AdjustmentReasonDto,
  CancelTransferDto,
  InventoryOverviewDto,
  MovementDto,
  MovementQueryDto,
  OverviewQueryDto,
  ProductStockDto,
  ReceiptInputDto,
  ReorderLevelDto,
  ReorderLevelInputDto,
  ReportDto,
  ReportParamsDto,
  ReportQueryDto,
  StockQueryDto,
  StockRowDto,
  TransferDto,
  TransferInputDto,
  TransferPageQueryDto,
} from './stock.dto';

const date = (value?: string) => (value ? new Date(value) : undefined);

/** Costs are left out entirely, not just emptied, for callers who may not see them. */
function rowDto(row: StockRow, visible: boolean): StockRowDto {
  if (visible) return row;
  const { unitCost, value, ...rest } = row;
  void unitCost;
  void value;
  return rest;
}

/** Movements carry costs internally; they are never part of the response. */
function movementDto(m: MovementView): MovementDto {
  return {
    id: m.id,
    kind: m.kind,
    locationId: m.locationId,
    productId: m.productId,
    productName: m.productName,
    sku: m.sku,
    batchId: m.batchId,
    batchNumber: m.batchNumber,
    expiryDate: m.expiryDate,
    delta: m.delta,
    before: m.before,
    after: m.after,
    entered: m.entered,
    document: m.document,
    actorId: m.actorId,
    actorName: m.actorName,
    createdAt: m.createdAt,
  };
}

@ApiTags('inventory')
@Controller('tenant/inventory')
export class StockController {
  constructor(private readonly stock: InventoryQueryService) {}

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get('overview')
  @ApiEnvelope(InventoryOverviewDto)
  async overview(@CurrentTenant() access: TenantAccess, @Query() query: OverviewQueryDto) {
    const overview = await this.stock.overview(access, query.locationId);
    if (!overview.costsVisible) {
      const copy: Partial<typeof overview> = { ...overview };
      delete copy.totalValue;
      return copy;
    }
    return overview;
  }

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get('stock')
  @ApiEnvelope(StockRowDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: StockQueryDto) {
    const { page, limit, sortBy, sortOrder, ...filter } = query;
    const found = await this.stock.page(access, filter, { page, limit, sortBy, sortOrder });
    return toPage(found, (row) => rowDto(row, found.context.costsVisible));
  }

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get('products/:id/stock')
  @ApiEnvelope(ProductStockDto)
  async product(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    const found = await this.stock.productStock(access, id);
    const visible = found.context.costsVisible;
    return {
      product: {
        id: found.product.id,
        name: found.product.name,
        sku: found.product.sku,
        baseUnitId: found.product.baseUnitId,
        tracksBatches: found.product.tracksBatches,
        status: found.product.status,
      },
      locations: found.locations.map((l) => {
        if (visible) return l;
        const copy: Partial<typeof l> = { ...l };
        delete copy.value;
        return copy;
      }),
      rows: found.rows.map((row) => rowDto(row, visible)),
      movements: found.movements.map(movementDto),
      costsVisible: visible,
      currency: found.context.currency,
    };
  }

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get('movements')
  @ApiEnvelope(MovementDto, 'page')
  async movements(@CurrentTenant() access: TenantAccess, @Query() query: MovementQueryDto) {
    const { page, limit, sortOrder, from, to, ...filter } = query;
    const found = await this.stock.movementPage(
      access,
      { ...filter, from: date(from), to: date(to) },
      { page, limit, sortBy: 'createdAt', sortOrder },
    );
    return toPage(found, movementDto);
  }

  /** Needs `inventory.adjust` at the location; the service checks which one. */
  @RequireLocationPermission(PERMISSION.inventoryAdjust)
  @Put('reorder-levels')
  @ApiEnvelope(ReorderLevelDto)
  async reorderLevel(
    @Body() body: ReorderLevelInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<ReorderLevelDto> {
    const level = await this.stock.setReorderLevel(toTenantActor(auth, meta), { ...body });
    return {
      locationId: level.locationId,
      productId: level.productId,
      reorderLevel: level.reorderLevel,
    };
  }
}

@ApiTags('inventory')
@Controller('tenant/inventory')
export class AdjustmentsController {
  constructor(
    private readonly adjustments: StockAdjustmentService,
    private readonly stock: InventoryQueryService,
  ) {}

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get('adjustment-reasons')
  @ApiEnvelope(AdjustmentReasonDto, 'array')
  reasons(): AdjustmentReasonDto[] {
    return ADJUSTMENT_REASON_KEYS.map((reason) => ({
      reason,
      directions: [...ADJUSTMENT_REASONS[reason]],
      noteRequired: reason === 'other',
    }));
  }

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get('adjustments')
  @ApiEnvelope(AdjustmentDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: AdjustmentPageQueryDto) {
    const { page, limit, sortOrder, from, to, ...filter } = query;
    const found = await this.adjustments.page(
      access,
      { page, limit, sortOrder, sortBy: 'postedAt' },
      { ...filter, from: date(from), to: date(to) },
    );
    const names = await this.stock.userNames(found.items.map((d) => d.postedBy));
    return toPage(found, (d) => this.dto(d, maySeeCosts(access), names));
  }

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get('adjustments/:id')
  @ApiEnvelope(AdjustmentDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    const document = await this.adjustments.get(access, id);
    const names = await this.stock.userNames([document.postedBy]);
    return this.dto(document, maySeeCosts(access), names);
  }

  /** Needs `inventory.adjust` at the location; the service checks which one. */
  @RequireLocationPermission(PERMISSION.inventoryAdjust)
  @Post('adjustments')
  @ApiEnvelope(AdjustmentDto, 'object', 201)
  async post(
    @Body() body: AdjustmentInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const document = await this.adjustments.post(actor, {
      locationId: body.locationId,
      reason: body.reason,
      note: body.note,
      clientRequestId: body.clientRequestId,
      lines: body.lines.map((line) => ({ ...line })),
    });
    const names = await this.stock.userNames([document.postedBy]);
    return this.dto(document, maySeeCosts(actor.tenant), names);
  }

  private dto(
    document: StockAdjustment,
    visible: boolean,
    names: ReadonlyMap<string, string>,
  ): AdjustmentDto {
    return {
      id: document.id,
      number: document.number,
      locationId: document.locationId,
      reason: document.reason,
      note: document.note,
      lines: document.lines.map((line) => {
        if (visible) return line;
        const { cost, ...rest } = line;
        void cost;
        return rest;
      }),
      postedBy: document.postedBy,
      postedByName: names.get(document.postedBy) ?? null,
      postedAt: document.postedAt,
      costsVisible: visible,
    };
  }
}

@ApiTags('inventory')
@Controller('tenant/inventory/transfers')
export class TransfersController {
  constructor(
    private readonly transfers: StockTransferService,
    private readonly stock: InventoryQueryService,
  ) {}

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get()
  @ApiEnvelope(TransferDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: TransferPageQueryDto) {
    const { page, limit, sortOrder, from, to, ...filter } = query;
    const found = await this.transfers.page(
      access,
      { page, limit, sortOrder, sortBy: 'createdAt' },
      { ...filter, from: date(from), to: date(to) },
    );
    const names = await this.names(found.items);
    return toPage(found, (t) => transferDto(t, names));
  }

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get(':id')
  @ApiEnvelope(TransferDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    const transfer = await this.transfers.get(access, id);
    return transferDto(transfer, await this.names([transfer]));
  }

  /** Needs `transfers.manage` at the source; the service checks which one. */
  @RequireLocationPermission(PERMISSION.transfersManage)
  @Post()
  @ApiEnvelope(TransferDto, 'object', 201)
  async create(
    @Body() body: TransferInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const transfer = await this.transfers.create(toTenantActor(auth, meta), {
      ...body,
      lines: body.lines.map((line) => ({ ...line })),
    });
    return transferDto(transfer, await this.names([transfer]));
  }

  @RequireLocationPermission(PERMISSION.transfersManage)
  @Post(':id/dispatch')
  @ApiEnvelope(TransferDto)
  async dispatch(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const transfer = await this.transfers.dispatch(toTenantActor(auth, meta), id);
    return transferDto(transfer, await this.names([transfer]));
  }

  @RequireLocationPermission(PERMISSION.transfersReceive)
  @Post(':id/receive')
  @ApiEnvelope(TransferDto)
  async receive(
    @Param('id', IdPipe) id: string,
    @Body() body: ReceiptInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const transfer = await this.transfers.receive(toTenantActor(auth, meta), id, {
      clientRequestId: body.clientRequestId,
      note: body.note,
      lines: body.lines.map((line) => ({ ...line })),
    });
    return transferDto(transfer, await this.names([transfer]));
  }

  @RequireLocationPermission(PERMISSION.transfersManage)
  @Post(':id/cancel')
  @ApiEnvelope(TransferDto)
  async cancel(
    @Param('id', IdPipe) id: string,
    @Body() body: CancelTransferDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const transfer = await this.transfers.cancel(toTenantActor(auth, meta), id, body.reason);
    return transferDto(transfer, await this.names([transfer]));
  }

  private names(transfers: readonly StockTransfer[]) {
    return this.stock.userNames(
      transfers.flatMap((t) => [
        ...t.history.map((e) => e.by),
        ...t.receipts.map((r) => r.receivedBy),
      ]),
    );
  }
}

function transferDto(t: StockTransfer, names: ReadonlyMap<string, string>): TransferDto {
  return {
    id: t.id,
    number: t.number,
    status: t.status,
    sourceLocationId: t.sourceLocationId,
    destinationLocationId: t.destinationLocationId,
    note: t.note,
    lines: t.lines.map((line) => ({
      id: line.id,
      productId: line.productId,
      sku: line.sku,
      productName: line.productName,
      packagingId: line.packagingId,
      unitId: line.unitId,
      factor: line.factor,
      quantity: line.quantity,
      baseQuantity: line.baseQuantity,
      baseUnitId: line.baseUnitId,
      batchId: line.batchId,
      batchNumber: line.batchNumber,
      expiryDate: line.expiryDate,
      dispatched: line.dispatched,
      received: line.received,
      returned: line.returned,
      inTransit: outstanding(line),
    })),
    receipts: t.receipts.map((r) => ({
      id: r.id,
      lines: [...r.lines],
      note: r.note,
      receivedBy: r.receivedBy,
      receivedByName: names.get(r.receivedBy) ?? null,
      receivedAt: r.receivedAt,
    })),
    history: t.history.map((e) => ({ ...e, byName: names.get(e.by) ?? null })),
    cancelReason: t.cancelReason,
    version: t.version,
    createdBy: t.createdBy,
    createdAt: t.createdAt,
    dispatchedAt: t.dispatchedAt,
    closedAt: t.closedAt,
  };
}

@ApiTags('inventory')
@Controller('tenant/inventory/reports')
export class ReportsController {
  constructor(private readonly reports: InventoryReportService) {}

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get(':report')
  @ApiEnvelope(ReportDto)
  async report(
    @CurrentTenant() access: TenantAccess,
    @Param() { report }: ReportParamsDto,
    @Query() query: ReportQueryDto,
  ) {
    const { page, limit, filter } = split(query);
    return { report, ...(await this.reports.page(access, report, filter, page, limit)) };
  }

  /**
   * The same report as CSV, written row by row: the same filters and location access as the
   * report, cost columns only with `catalog.costs.read`, at most 50 000 rows.
   */
  @RequireLocationPermission(PERMISSION.inventoryRead)
  @ExpensiveRateLimited()
  @Get(':report/export')
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'CSV, UTF-8', schema: { type: 'string', format: 'binary' } })
  async export(
    @CurrentTenant() access: TenantAccess,
    @Param() { report }: ReportParamsDto,
    @Query() query: ReportQueryDto,
    @Res() response: Response,
  ): Promise<void> {
    const { filter } = split(query);
    const rows = this.reports.export(access, report, filter);
    // The first row is produced before anything is sent, so an error still becomes a JSON error.
    const first = await rows.next();
    const stamp = new Date().toISOString().slice(0, 10);
    response.status(200);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${report}-${stamp}.csv"`);
    response.setHeader('Cache-Control', 'no-store');
    response.write(BOM);
    if (!first.done) response.write(csvRow(first.value));
    for await (const row of rows) {
      if (!response.write(csvRow(row))) {
        await new Promise<void>((resolve) => response.once('drain', resolve));
      }
    }
    response.end();
  }
}

function split(query: ReportQueryDto): { page: number; limit: number; filter: ReportFilter } {
  const { page, limit, sortOrder, from, to, ...rest } = query;
  void sortOrder;
  return { page, limit, filter: { ...rest, from: date(from), to: date(to) } };
}
