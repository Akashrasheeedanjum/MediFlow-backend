import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CurrentTenant,
  CurrentUser,
  ReqMeta,
  RequireLocationPermission,
  RequireTenantPermission,
  type RequestMeta,
} from '../../../../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../../../../common/decorators/api-envelope.decorator';
import { StatusDto } from '../../../../../common/dto/envelope.dto';
import { IdPipe } from '../../../../../common/pipes/object-id.pipe';
import type { AuthContext } from '../../../../../common/types/authenticated-request';
import { toTenantActor } from '../../../../../common/utils/request-actor';
import { toPage } from '../../../../../common/utils/to-page';
import { notFound } from '../../../../../core/contracts/domain-error';
import type { TenantAccess } from '../../../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../../../audit/domain/audit-log';
import { InvitationService } from '../../../application/invitation.service';
import { MemberService } from '../../../application/member.service';
import { RoleService } from '../../../application/role.service';
import { TenantRepository } from '../../../domain/repositories/tenant.repository';
import {
  AuditPageQueryDto,
  AuditRecordDto,
  CreatedAtPageQueryDto,
  CreateInvitationDto,
  CreateRoleDto,
  InvitationDto,
  MemberDto,
  MemberPageQueryDto,
  PermissionDto,
  RoleDto,
  AssignmentsDto,
  TenantDto,
  UpdateRoleDto,
} from '../../dto/tenancy.dto';
import { toAuditDto, toInvitationDto, toMemberDto, toRoleDto, toTenantDto } from '../../mappers';

const OK: StatusDto = { status: 'ok' };

/** The selected organization. No route accepts a tenant id: it always comes from the session. */
@ApiTags('tenant')
@Controller('tenant')
export class TenantController {
  constructor(
    private readonly tenants: TenantRepository,
    private readonly members: MemberService,
    private readonly invitations: InvitationService,
    private readonly roles: RoleService,
    private readonly audit: AuditLog,
  ) {}

  @RequireLocationPermission(PERMISSION.tenantRead)
  @Get()
  @ApiEnvelope(TenantDto)
  async current(@CurrentTenant() { scope }: TenantAccess): Promise<TenantDto> {
    const tenant = await this.tenants.findById(scope.tenantId);
    if (!tenant) throw notFound('Tenant');
    return toTenantDto(tenant);
  }

  @RequireTenantPermission(PERMISSION.membersRead)
  @Get('members')
  @ApiEnvelope(MemberDto, 'page')
  async listMembers(@CurrentTenant() { scope }: TenantAccess, @Query() query: MemberPageQueryDto) {
    return toPage(await this.members.page(scope, query, query.status), toMemberDto);
  }

  @RequireTenantPermission(PERMISSION.membersManage)
  @Put('members/:id/roles')
  @ApiEnvelope(StatusDto)
  async setMemberRoles(
    @Param('id', IdPipe) id: string,
    @Body() body: AssignmentsDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StatusDto> {
    await this.members.setAssignments(toTenantActor(auth, meta), id, body.assignments);
    return OK;
  }

  @RequireTenantPermission(PERMISSION.membersManage)
  @Delete('members/:id')
  @ApiEnvelope(StatusDto)
  async removeMember(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StatusDto> {
    await this.members.remove(toTenantActor(auth, meta), id);
    return OK;
  }

  @RequireTenantPermission(PERMISSION.invitationsManage)
  @Get('invitations')
  @ApiEnvelope(InvitationDto, 'page')
  async listInvitations(
    @CurrentTenant() { scope }: TenantAccess,
    @Query() query: CreatedAtPageQueryDto,
  ) {
    return toPage(await this.invitations.page(scope, query), toInvitationDto);
  }

  @RequireTenantPermission(PERMISSION.invitationsManage)
  @Post('invitations')
  @ApiEnvelope(InvitationDto, 'object', 201)
  async invite(
    @Body() body: CreateInvitationDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<InvitationDto> {
    return toInvitationDto(await this.invitations.create(toTenantActor(auth, meta), body));
  }

  @RequireTenantPermission(PERMISSION.invitationsManage)
  @Delete('invitations/:id')
  @ApiEnvelope(StatusDto)
  async revokeInvitation(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StatusDto> {
    await this.invitations.revoke(toTenantActor(auth, meta), id);
    return OK;
  }

  @RequireTenantPermission(PERMISSION.rolesRead)
  @Get('roles')
  @ApiEnvelope(RoleDto, 'array')
  async listRoles(@CurrentTenant() { scope }: TenantAccess): Promise<RoleDto[]> {
    return (await this.roles.list(scope)).map(toRoleDto);
  }

  @RequireTenantPermission(PERMISSION.rolesRead)
  @Get('permissions')
  @ApiEnvelope(PermissionDto, 'array')
  async listPermissions(): Promise<PermissionDto[]> {
    const permissions = await this.roles.listPermissions();
    return permissions.map(({ key, description }) => ({ key, description }));
  }

  @RequireTenantPermission(PERMISSION.rolesManage)
  @Post('roles')
  @ApiEnvelope(RoleDto, 'object', 201)
  async createRole(
    @Body() body: CreateRoleDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<RoleDto> {
    return toRoleDto(await this.roles.create(toTenantActor(auth, meta), body));
  }

  @RequireTenantPermission(PERMISSION.rolesManage)
  @Put('roles/:id')
  @ApiEnvelope(RoleDto)
  async updateRole(
    @Param('id', IdPipe) id: string,
    @Body() body: UpdateRoleDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<RoleDto> {
    return toRoleDto(await this.roles.update(toTenantActor(auth, meta), id, body));
  }

  @RequireTenantPermission(PERMISSION.rolesManage)
  @Delete('roles/:id')
  @ApiEnvelope(StatusDto)
  async deleteRole(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StatusDto> {
    await this.roles.delete(toTenantActor(auth, meta), id);
    return OK;
  }

  @RequireTenantPermission(PERMISSION.auditRead)
  @Get('audit-logs')
  @ApiEnvelope(AuditRecordDto, 'page')
  async listAudit(@CurrentTenant() { scope }: TenantAccess, @Query() query: AuditPageQueryDto) {
    return toPage(await this.audit.pageTenant(scope, query, query.action), toAuditDto);
  }
}
