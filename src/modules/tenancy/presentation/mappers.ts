import type { RequestMeta } from '../../../common/decorators/access.decorators';
import { Paginated } from '../../../common/interceptors/response-envelope.interceptor';
import type { AuthContext } from '../../../common/types/authenticated-request';
import { forbidden } from '../../../core/contracts/domain-error';
import type { Page } from '../../../core/contracts/pagination';
import type { Role } from '../../access-control/domain/entities/role';
import type { AuditRecord } from '../../audit/domain/audit-log';
import type { Actor, TenantActor } from '../application/actor';
import type { Member } from '../application/member.service';
import type { Invitation, Tenant } from '../domain/entities/tenant';
import type {
  AuditRecordDto,
  InvitationDto,
  MemberDto,
  RoleDto,
  TenantDto,
} from './dto/tenancy.dto';

export const toActor = (auth: AuthContext, meta: RequestMeta): Actor => ({
  userId: auth.userId,
  email: auth.email,
  emailVerified: auth.emailVerified,
  requestId: meta.requestId,
  ip: meta.ip,
});

export function toTenantActor(auth: AuthContext, meta: RequestMeta): TenantActor {
  if (!auth.tenant) throw forbidden('TENANT_REQUIRED', 'Select an organization first');
  return { ...toActor(auth, meta), tenant: auth.tenant };
}

export const toPage = <T, R>(page: Page<T>, map: (item: T) => R): Paginated<R> =>
  new Paginated(page.items.map(map), page.total, page.page, page.limit);

export const toTenantDto = ({ id, name, slug, status, createdAt }: Tenant): TenantDto => ({
  id,
  name,
  slug,
  status,
  createdAt,
});

export const toMemberDto = (member: Member): MemberDto => ({
  id: member.id,
  userId: member.userId,
  roleIds: [...member.roleIds],
  status: member.status,
  createdAt: member.createdAt,
  user: member.user && { email: member.user.email, displayName: member.user.displayName },
});

export const toInvitationDto = (invitation: Invitation): InvitationDto => ({
  id: invitation.id,
  email: invitation.email,
  roleIds: [...invitation.roleIds],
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
