import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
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
  TenantDto,
  TenantPageQueryDto,
  TenantStatusDto,
} from '../../dto/tenancy.dto';
import { toActor, toAuditDto, toPage, toTenantDto } from '../../mappers';

@ApiTags('platform')
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly tenants: PlatformTenantService,
    private readonly audit: AuditLog,
  ) {}

  @RequirePlatformPermission(PERMISSION.platformTenantsRead)
  @Get('tenants')
  @ApiEnvelope(TenantDto, 'page')
  async listTenants(@Query() query: TenantPageQueryDto) {
    return toPage(await this.tenants.page(query, query.status), toTenantDto);
  }

  @RequirePlatformPermission(PERMISSION.platformTenantsManage)
  @Put('tenants/:id/status')
  @ApiEnvelope(TenantDto)
  async setTenantStatus(
    @Param('id', IdPipe) id: string,
    @Body() body: TenantStatusDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<TenantDto> {
    return toTenantDto(await this.tenants.setStatus(toActor(auth, meta), id, body.status));
  }

  @RequirePlatformPermission(PERMISSION.platformAuditRead)
  @Get('audit-logs')
  @ApiEnvelope(AuditRecordDto, 'page')
  async listAudit(@Query() query: AuditPageQueryDto) {
    return toPage(await this.audit.pagePlatform(query, query.action), toAuditDto);
  }
}
