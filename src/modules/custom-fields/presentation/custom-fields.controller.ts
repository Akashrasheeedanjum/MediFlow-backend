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
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { CustomFieldService } from '../application/custom-field.service';
import type { CustomFieldDefinition } from '../domain/definition';
import {
  CreateCustomFieldDto,
  CustomFieldDetailsDto,
  CustomFieldDto,
  CustomFieldListQueryDto,
  CustomFieldOptionsDto,
  CustomFieldOrderDto,
  CustomFieldStatusDto,
} from './custom-fields.dto';

const toDto = (field: CustomFieldDefinition): CustomFieldDto => ({
  ...field,
  validation: { ...field.validation },
  options: field.options.map((option) => ({ ...option })),
  defaultValue: Array.isArray(field.defaultValue)
    ? [...(field.defaultValue as string[])]
    : field.defaultValue,
});

/** Definitions only. Values are read and written through the records that carry them. */
@ApiTags('custom-fields')
@Controller('tenant/custom-fields')
export class CustomFieldsController {
  constructor(private readonly fields: CustomFieldService) {}

  @RequireLocationPermission(PERMISSION.customFieldsRead)
  @Get('options')
  @ApiEnvelope(CustomFieldOptionsDto)
  options(): CustomFieldOptionsDto {
    return this.fields.options();
  }

  @RequireLocationPermission(PERMISSION.customFieldsRead)
  @Get()
  @ApiEnvelope(CustomFieldDto, 'array')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: CustomFieldListQueryDto) {
    const { entity, status } = query;
    return (await this.fields.list(access.scope, { entity, status })).map(toDto);
  }

  @RequireTenantPermission(PERMISSION.customFieldsManage)
  @Put('order')
  @ApiEnvelope(CustomFieldDto, 'array')
  async reorder(
    @Body() { entity, ids }: CustomFieldOrderDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return (await this.fields.reorder(toTenantActor(auth, meta), entity, ids)).map(toDto);
  }

  @RequireLocationPermission(PERMISSION.customFieldsRead)
  @Get(':id')
  @ApiEnvelope(CustomFieldDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return toDto(await this.fields.get(access.scope, id));
  }

  @RequireTenantPermission(PERMISSION.customFieldsManage)
  @Post()
  @ApiEnvelope(CustomFieldDto, 'object', 201)
  async create(
    @Body() body: CreateCustomFieldDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return toDto(await this.fields.create(toTenantActor(auth, meta), body));
  }

  @RequireTenantPermission(PERMISSION.customFieldsManage)
  @Put(':id')
  @ApiEnvelope(CustomFieldDto)
  async update(
    @Param('id', IdPipe) id: string,
    @Body() body: CustomFieldDetailsDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return toDto(await this.fields.update(toTenantActor(auth, meta), id, body));
  }

  @RequireTenantPermission(PERMISSION.customFieldsManage)
  @Put(':id/status')
  @ApiEnvelope(CustomFieldDto)
  async setStatus(
    @Param('id', IdPipe) id: string,
    @Body() { status }: CustomFieldStatusDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return toDto(await this.fields.setStatus(toTenantActor(auth, meta), id, status));
  }
}
