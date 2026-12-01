import type { Role } from '../../access-control/domain/entities/role';
import type { AuditRecord } from '../../audit/domain/audit-log';
import type { Member } from '../application/member.service';
import type { Invitation, Tenant } from '../domain/entities/tenant';
import type {
  AuditRecordDto,
  InvitationDto,
  MemberDto,
  PlatformTenantDto,
  RoleDto,
  TenantDto,
} from './dto/tenancy.dto';

export const toTenantDto = ({ id, name, slug, status, createdAt }: Tenant): TenantDto => ({
  id,
  name,
  slug,
  status,
  createdAt,
});

/** Basic information only: the platform never sees what a company does. */
export const toPlatformTenantDto = (tenant: Tenant): PlatformTenantDto => ({
  ...toTenantDto(tenant),
  adminEmail: tenant.adminEmail,
  adminJoined: tenant.ownerAssignedAt !== null,
});

export const toMemberDto = (member: Member): MemberDto => ({
  id: member.id,
  userId: member.userId,
  assignments: [...member.assignments],
  status: member.status,
  createdAt: member.createdAt,
  user: member.user && { email: member.user.email, displayName: member.user.displayName },
});

export const toInvitationDto = (invitation: Invitation): InvitationDto => ({
  id: invitation.id,
  email: invitation.email,
  assignments: [...invitation.assignments],
  status: invitation.status,
  expiresAt: invitation.expiresAt,
  createdAt: invitation.createdAt,
});

export const toRoleDto = ({ id, key, name, permissions }: Role): RoleDto => ({
  id,
  key,
  name,
  permissions: [...permissions],
});

export const toAuditDto = (record: AuditRecord): AuditRecordDto => ({
  id: record.id,
  action: record.action,
  actorId: record.actorId,
  targetType: record.targetType,
  targetId: record.targetId,
  requestId: record.requestId,
  createdAt: record.createdAt,
  metadata: record.metadata,
});
