import { Inject, Injectable } from '@nestjs/common';
import { securityConfig, type SecurityConfig } from '../../../config/namespaces/security.config';
import { notFound, unauthenticated } from '../../../core/contracts/domain-error';
import { createOneTimeToken, hashToken } from '../../../core/security/one-time-token';
import { AuditLog } from '../../audit/domain/audit-log';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import { TenantAccessService } from '../../tenancy/application/tenant-access.service';
import { SessionRepository, type Session } from '../domain/session';
import { TokenService } from './contracts/token-service';
import type { ClientInfo } from './client-info';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly users: UserRepository,
    private readonly tokens: TokenService,
    private readonly tenantAccess: TenantAccessService,
    private readonly audit: AuditLog,
    @Inject(securityConfig.KEY) private readonly config: SecurityConfig,
  ) {}

  async start(userId: string, client: ClientInfo): Promise<IssuedTokens> {
    const expiresAt = new Date(Date.now() + this.config.refreshTtlMs);
    const placeholder = hashToken(createOneTimeToken());
    const session = await this.sessions.create({
      userId,
      tokenHash: placeholder,
      expiresAt,
      ip: client.ip,
      userAgent: client.userAgent,
    });
    const refreshToken = await this.signRefresh(session);
    const now = new Date();
    const ready = await this.sessions.rotate(session.id, placeholder, hashToken(refreshToken), now);
    if (!ready) throw unauthenticated();
    return this.issue(ready, refreshToken);
  }

  async refresh(presented: string | undefined, client: ClientInfo): Promise<IssuedTokens> {
    const claims = presented ? await this.tokens.verifyRefresh(presented) : null;
    if (!presented || !claims) throw unauthenticated();

    const now = new Date();
    const session = await this.sessions.findActive(claims.sessionId, now);
    if (!session || session.userId !== claims.userId) throw unauthenticated();
    const user = await this.users.findById(claims.userId);
    if (user?.status !== 'active') throw unauthenticated();

    const refreshToken = await this.signRefresh(session);
    const rotated = await this.sessions.rotate(
      session.id,
      hashToken(presented),
      hashToken(refreshToken),
      now,
    );
    if (!rotated) {
      // A validly signed but already used token means that it may have been stolen.
      if (await this.sessions.revoke(session.id, session.userId, 'token-reuse')) {
        await this.record('auth.refresh.reuse-detected', session, client);
      }
      throw unauthenticated();
    }
    return this.issue(rotated, refreshToken);
  }

  /** Works with an expired access token, because logging out must never fail for that reason. */
  async logout(refreshToken: string | undefined, client: ClientInfo): Promise<void> {
    const claims = refreshToken ? await this.tokens.verifyRefresh(refreshToken) : null;
    if (claims && (await this.sessions.revoke(claims.sessionId, claims.userId, 'logout'))) {
      await this.record('auth.logout', { id: claims.sessionId, userId: claims.userId }, client);
    }
  }

  /** The requested id is only a wish: membership decides whether the session may select it. */
  async selectTenant(
    sessionId: string,
    userId: string,
    tenantId: string | null,
    client: ClientInfo,
  ): Promise<string> {
    if (tenantId !== null) {
      const user = await this.users.findById(userId);
      const access = await this.tenantAccess.resolve(userId, tenantId);
      if (!user || user.platformRoleIds.length > 0 || !access) throw notFound('Tenant');
    }
    const session = await this.sessions.setActiveTenant(sessionId, userId, tenantId, new Date());
    if (!session) throw unauthenticated();
    await this.record('auth.tenant.selected', session, client, tenantId ?? '');
    return this.signAccess(session);
  }

  list(userId: string): Promise<Session[]> {
    return this.sessions.listActive(userId, new Date());
  }

  async revoke(userId: string, sessionId: string, client: ClientInfo): Promise<void> {
    if (!(await this.sessions.revoke(sessionId, userId, 'user-revoked'))) throw notFound('Session');
    await this.record('auth.session.revoked', { id: sessionId, userId }, client);
  }

  async revokeAll(userId: string, client: ClientInfo): Promise<void> {
    await this.sessions.revokeAll(userId, 'user-revoked');
    await this.record('auth.session.all-revoked', { id: null, userId }, client);
  }

  private async issue(session: Session, refreshToken: string): Promise<IssuedTokens> {
    const accessToken = await this.signAccess(session);
    return { accessToken, refreshToken, refreshExpiresAt: session.expiresAt };
  }

  private signAccess(session: Session): Promise<string> {
    return this.tokens.signAccess({
      userId: session.userId,
      sessionId: session.id,
      tenantId: session.activeTenantId,
    });
  }

  private signRefresh(session: Session): Promise<string> {
    return this.tokens.signRefresh(
      { userId: session.userId, sessionId: session.id },
      session.expiresAt,
    );
  }

  private record(
    action: string,
    session: { id: string | null; userId: string },
    client: ClientInfo,
    tenantId?: string,
  ): Promise<void> {
    return this.audit.recordPlatform({
      action,
      actorId: session.userId,
      targetType: 'session',
      targetId: session.id,
      requestId: client.requestId,
      ip: client.ip,
      ...(tenantId === undefined ? {} : { metadata: { tenantId } }),
    });
  }
}
