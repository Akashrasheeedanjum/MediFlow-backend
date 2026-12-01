import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  Authenticated,
  AuthRateLimited,
  CurrentUser,
  ReqMeta,
  type RequestMeta,
} from '../../../../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../../../../common/decorators/api-envelope.decorator';
import type { AuthContext } from '../../../../../common/types/authenticated-request';
import { InvitationAcceptanceService } from '../../../application/invitation-acceptance.service';
import { TenantProvisioningService } from '../../../application/tenant-provisioning.service';
import { AcceptInvitationDto, CreateTenantDto, TenantDto } from '../../dto/tenancy.dto';
import { toActor } from '../../../../../common/utils/request-actor';
import { toTenantDto } from '../../mappers';

/** What a signed-in user can do before selecting an organization. */
@ApiTags('tenants')
@Controller('tenants')
export class TenantsController {
  constructor(
    private readonly provisioning: TenantProvisioningService,
    private readonly acceptance: InvitationAcceptanceService,
  ) {}

  @Authenticated()
  @Get()
  @ApiEnvelope(TenantDto, 'array')
  async listMine(@CurrentUser() auth: AuthContext): Promise<TenantDto[]> {
    return (await this.provisioning.listFor(auth.userId)).map(toTenantDto);
  }

  @Authenticated()
  @AuthRateLimited()
  @Post()
  @ApiEnvelope(TenantDto, 'object', 201)
  async create(
    @Body() body: CreateTenantDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<TenantDto> {
    return toTenantDto(await this.provisioning.create(body, toActor(auth, meta)));
  }

  @Authenticated()
  @AuthRateLimited()
  @Post('invitations/accept')
  @ApiEnvelope(TenantDto)
  async accept(
    @Body() body: AcceptInvitationDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<TenantDto> {
    return toTenantDto(await this.acceptance.accept(body.token, toActor(auth, meta)));
  }
}
