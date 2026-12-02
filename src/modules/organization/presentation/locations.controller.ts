import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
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
import { IdPipe } from '../../../common/pipes/object-id.pipe';
import type { AuthContext } from '../../../common/types/authenticated-request';
import { toTenantActor } from '../../../common/utils/request-actor';
import { toPage } from '../../../common/utils/to-page';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { toCustomFieldsJson } from '../../custom-fields/presentation/custom-field-values.dto';
import { LocationService } from '../application/location.service';
import type { Location } from '../domain/location';
import {
  ActiveStatusDto,
  CreateLocationDto,
  LocationDetailsDto,
  LocationDto,
  LocationPageQueryDto,
} from './organization.dto';

const toDto = (location: Location): LocationDto => ({
  ...location,
  openingHours: [...location.openingHours],
  customFields: toCustomFieldsJson(location.customFields),
});

@ApiTags('locations')
@Controller('tenant/locations')
export class LocationsController {
  constructor(private readonly locations: LocationService) {}

  @RequireLocationPermission(PERMISSION.locationsRead)
  @Get()
  @ApiEnvelope(LocationDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: LocationPageQueryDto) {
    const { type, status } = query;
    return toPage(await this.locations.page(access, query, { type, status }), toDto);
  }

  @RequireLocationPermission(PERMISSION.locationsRead)
  @Get(':id')
  @ApiEnvelope(LocationDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return toDto(await this.locations.get(access, id));
  }

  @RequireTenantPermission(PERMISSION.locationsManage)
  @Post()
  @ApiEnvelope(LocationDto, 'object', 201)
  async create(
    @Body() body: CreateLocationDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return toDto(await this.locations.create(toTenantActor(auth, meta), body));
  }

  @RequireLocationPermission(PERMISSION.locationsManage)
  @Put(':id')
  @ApiEnvelope(LocationDto)
  async update(
    @Param('id', IdPipe) id: string,
    @Body() body: LocationDetailsDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return toDto(await this.locations.update(toTenantActor(auth, meta), id, body));
  }

  @RequireTenantPermission(PERMISSION.locationsManage)
  @Put(':id/status')
  @ApiEnvelope(LocationDto)
  async setStatus(
    @Param('id', IdPipe) id: string,
    @Body() body: ActiveStatusDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return toDto(await this.locations.setStatus(toTenantActor(auth, meta), id, body.status));
  }
}
