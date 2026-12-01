import type { TenantAccess } from './tenant-access';

export interface Actor {
  userId: string;
  email: string;
  emailVerified: boolean;
  isPlatformUser: boolean;
  requestId: string;
  ip: string;
}

/** An actor working inside a verified tenant. */
export interface TenantActor extends Actor {
  tenant: TenantAccess;
}

type Metadata = Record<string, string | number | boolean | readonly string[]>;

export const auditEntry = (
  actor: Pick<Actor, 'userId' | 'requestId' | 'ip'>,
  action: string,
  targetType: string,
  targetId: string | null,
  metadata?: Metadata,
) => ({
  action,
  actorId: actor.userId,
  targetType,
  targetId,
  requestId: actor.requestId,
  ip: actor.ip,
  ...(metadata ? { metadata } : {}),
});
