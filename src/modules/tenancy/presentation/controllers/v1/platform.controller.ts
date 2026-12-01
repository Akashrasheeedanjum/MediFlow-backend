import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  ReqMeta,
  RequirePlatformPermission,
  type RequestMeta,
} from '../../../../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../../../../common/decorators/api-envelope.decorator';
import { IdPipe } from '../../../../../common/pipes/object-id.pipe';
import type { AuthContext } from '../../../../../common/types/authenticated-request';
import { PERMISSION } from '../../../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../../../audit/domain/audit-log';
import { PlatformTenantService } from '../../../application/platform-tenant.service';
import {
  AuditPageQueryDto,
  AuditRecordDto,
  AdminEmailDto,
  CreatePlatformTenantDto,
  PlatformSettingsDto,
  PlatformTenantDto,
  TenantPageQueryDto,
  TenantStatusDto,
} from '../../dto/tenancy.dto';
import { toActor } from '../../../../../common/utils/request-actor';
import { toPage } from '../../../../../common/utils/to-page';
import { PlatformSettingsService } from '../../../../platform/application/platform-settings.service';
import { TenantProvisioningService } from '../../../application/tenant-provisioning.service';
import { toAuditDto, toPlatformTenantDto } from '../../mappers';

@ApiTags('platform')
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly tenants: PlatformTenantService,
    private readonly audit: AuditLog,
    private readonly provisioning: TenantProvisioningService,
    private readonly settings: PlatformSettingsService,
  ) {}

  @RequirePlatformPermission(PERMISSION.platformTenantsRead)
  @Get('tenants')
  @ApiEnvelope(PlatformTenantDto, 'page')
  async listTenants(@Query() query: TenantPageQueryDto) {
    return toPage(await this.tenants.page(query, query.status), toPlatformTenantDto);
  }

  @RequirePlatformPermission(PERMISSION.platformTenantsManage)
  @Put('tenants/:id/status')
  @ApiEnvelope(PlatformTenantDto)
  async setTenantStatus(
    @Param('id', IdPipe) id: string,
    @Body() body: TenantStatusDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<PlatformTenantDto> {
    return toPlatformTenantDto(await this.tenants.setStatus(toActor(auth, meta), id, body.status));
  }

  @RequirePlatformPermission(PERMISSION.platformTenantsManage)
  @Post('tenants')
  @ApiEnvelope(PlatformTenantDto, 'object', 201)
  async createTenant(
    @Body() body: CreatePlatformTenantDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<PlatformTenantDto> {
    return toPlatformTenantDto(await this.provisioning.createForAdmin(body, toActor(auth, meta)));
  }

  @RequirePlatformPermission(PERMISSION.platformTenantsManage)
  @Post('tenants/:id/admin-invitation')
  @ApiEnvelope(PlatformTenantDto)
  async inviteAdmin(
    @Param('id', IdPipe) id: string,
    @Body() body: AdminEmailDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<PlatformTenantDto> {
    const actor = toActor(auth, meta);
    return toPlatformTenantDto(await this.provisioning.reinviteAdmin(id, body.adminEmail, actor));
  }

  @RequirePlatformPermission(PERMISSION.platformSettingsManage)
  @Get('settings')
  @ApiEnvelope(PlatformSettingsDto)
  getSettings(): Promise<PlatformSettingsDto> {
    return this.settings.get();
  }

  @RequirePlatformPermission(PERMISSION.platformSettingsManage)
  @Put('settings')
  @ApiEnvelope(PlatformSettingsDto)
  updateSettings(
    @Body() { selfRegistration, requireApproval }: PlatformSettingsDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<PlatformSettingsDto> {
    return this.settings.update(toActor(auth, meta), { selfRegistration, requireApproval });
  }

  @RequirePlatformPermission(PERMISSION.platformAuditRead)
  @Get('audit-logs')
  @ApiEnvelope(AuditRecordDto, 'page')
  async listAudit(@Query() query: AuditPageQueryDto) {
    return toPage(await this.audit.pagePlatform(query, query.action), toAuditDto);
  }
}
