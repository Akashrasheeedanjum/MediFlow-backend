import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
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
import { BatchService } from '../application/batch.service';
import { OpeningStockService } from '../application/opening-stock.service';
import type { Batch } from '../domain/batch';
import type { OpeningStock } from '../domain/opening-stock';
import {
  BatchDto,
  BatchQueryDto,
  OpeningStockDto,
  OpeningStockInputDto,
  OpeningStockPageQueryDto,
} from './inventory.dto';

/** Costs are left out entirely, not just emptied, for callers who may not see them. */
function withoutCost<T extends { cost: unknown }>(item: T, visible: boolean) {
  if (visible) return item;
  const copy: Partial<T> = { ...item };
  delete copy.cost;
  return copy as Omit<T, 'cost'>;
}

export function openingDto(document: OpeningStock, visible: boolean): OpeningStockDto {
  return {
    id: document.id,
    number: document.number,
    locationId: document.locationId,
    note: document.note,
    lines: document.lines.map((line) => withoutCost(line, visible)),
    currency: document.currency,
    postedBy: document.postedBy,
    postedAt: document.postedAt,
    costsVisible: visible,
  };
}

const batchDto = (batch: Batch, visible: boolean): BatchDto =>
  withoutCost(
    {
      id: batch.id,
      productId: batch.productId,
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate,
      manufacturingDate: batch.manufacturingDate,
      cost: batch.cost,
    },
    visible,
  );

@ApiTags('inventory')
@Controller('tenant/inventory/opening-stock')
export class OpeningStockController {
  constructor(private readonly opening: OpeningStockService) {}

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get()
  @ApiEnvelope(OpeningStockDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: OpeningStockPageQueryDto) {
    const page = await this.opening.page(
      access,
      { ...query, sortBy: 'postedAt' },
      { locationId: query.locationId },
    );
    return toPage(page, (document) => openingDto(document, maySeeCosts(access)));
  }

  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get(':id')
  @ApiEnvelope(OpeningStockDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return openingDto(await this.opening.get(access, id), maySeeCosts(access));
  }

  /** Needs `inventory.adjust` at the location; the service checks which one. */
  @RequireLocationPermission(PERMISSION.inventoryAdjust)
  @Post()
  @ApiEnvelope(OpeningStockDto, 'object', 201)
  async post(
    @Body() body: OpeningStockInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const document = await this.opening.post(actor, {
      locationId: body.locationId,
      note: body.note,
      currency: body.currency,
      clientRequestId: body.clientRequestId,
      lines: body.lines.map((line) => ({ ...line })),
    });
    return openingDto(document, maySeeCosts(actor.tenant));
  }
}

@ApiTags('inventory')
@Controller('tenant/batches')
export class BatchesController {
  constructor(private readonly batches: BatchService) {}

  /** Earliest expiry first. Batches belong to the company; stock per location comes in 3d. */
  @RequireLocationPermission(PERMISSION.inventoryRead)
  @Get()
  @ApiEnvelope(BatchDto, 'array')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: BatchQueryDto) {
    const { productId, q, limit } = query;
    const batches = await this.batches.list(access.scope, { productId, q }, limit);
    return batches.map((batch) => batchDto(batch, maySeeCosts(access)));
  }
}
