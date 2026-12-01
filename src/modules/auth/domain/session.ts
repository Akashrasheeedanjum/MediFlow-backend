export interface Session {
  readonly id: string;
  readonly userId: string;
  readonly activeTenantId: string | null;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
  readonly ip: string;
  readonly userAgent: string;
}

export interface NewSession {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  ip: string;
  userAgent: string;
}

export type RevocationReason = 'logout' | 'user-revoked' | 'token-reuse' | 'password-reset';

export abstract class SessionRepository {
  abstract create(session: NewSession): Promise<Session>;
  /** Null when the session is revoked, expired or unknown. */
  abstract findActive(id: string, now: Date): Promise<Session | null>;
  abstract listActive(userId: string, now: Date): Promise<Session[]>;
  /** Atomic: of two calls presenting the same token, only one succeeds. */
  abstract rotate(
    id: string,
    currentHash: string,
    nextHash: string,
    now: Date,
  ): Promise<Session | null>;
  abstract setActiveTenant(
    id: string,
    userId: string,
    tenantId: string | null,
    now: Date,
  ): Promise<Session | null>;
  abstract revoke(id: string, userId: string, reason: RevocationReason): Promise<boolean>;
  abstract revokeAll(userId: string, reason: RevocationReason): Promise<void>;
}
