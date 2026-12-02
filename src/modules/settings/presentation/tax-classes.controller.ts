import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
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
import { TaxClassService } from '../application/tax-class.service';
import {
  CreateTaxClassDto,
  TaxClassDetailsDto,
  TaxClassDto,
  TaxClassStatusDto,
} from './settings.dto';

@ApiTags('settings')
@Controller('tenant/tax-classes')
export class TaxClassesController {
  constructor(private readonly classes: TaxClassService) {}

  @RequireLocationPermission(PERMISSION.settingsRead)
  @Get()
  @ApiEnvelope(TaxClassDto, 'array')
  list(@CurrentTenant() access: TenantAccess): Promise<TaxClassDto[]> {
    return this.classes.list(access.scope);
  }

  @RequireTenantPermission(PERMISSION.settingsManage)
  @Post()
  @ApiEnvelope(TaxClassDto, 'object', 201)
  create(
    @Body() { code, name, rate }: CreateTaxClassDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<TaxClassDto> {
    return this.classes.create(toTenantActor(auth, meta), { code, name, rate });
  }

  @RequireTenantPermission(PERMISSION.settingsManage)
  @Put(':id')
  @ApiEnvelope(TaxClassDto)
  update(
    @Param('id', IdPipe) id: string,
    @Body() { name, rate }: TaxClassDetailsDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<TaxClassDto> {
    return this.classes.update(toTenantActor(auth, meta), id, { name, rate });
  }

  @RequireTenantPermission(PERMISSION.settingsManage)
  @Put(':id/status')
  @ApiEnvelope(TaxClassDto)
  setStatus(
    @Param('id', IdPipe) id: string,
    @Body() { status }: TaxClassStatusDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<TaxClassDto> {
    return this.classes.setStatus(toTenantActor(auth, meta), id, status);
  }

  @RequireTenantPermission(PERMISSION.settingsManage)
  @Put(':id/default')
  @ApiEnvelope(TaxClassDto)
  makeDefault(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<TaxClassDto> {
    return this.classes.makeDefault(toTenantActor(auth, meta), id);
  }
}
