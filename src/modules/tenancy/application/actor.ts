import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import type { AuditEntry } from '../../audit/domain/audit-log';

export interface Actor {
  userId: string;
  email: string;
  emailVerified: boolean;
  requestId: string;
  ip: string;
}

/** An actor working inside a verified tenant. */
export interface TenantActor extends Actor {
  tenant: TenantAccess;
}

export const auditEntry = (
  actor: Pick<Actor, 'userId' | 'requestId' | 'ip'>,
  action: string,
  targetType: string,
  targetId: string | null,
  metadata?: AuditEntry['metadata'],
): AuditEntry => ({
  action,
  actorId: actor.userId,
  targetType,
  targetId,
  requestId: actor.requestId,
  ip: actor.ip,
  ...(metadata ? { metadata } : {}),
});
