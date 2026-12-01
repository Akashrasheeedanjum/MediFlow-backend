import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../../common/types/authenticated-request';
import { DomainError, unauthenticated } from '../../../core/contracts/domain-error';
import { PlatformRoleRepository } from '../../access-control/domain/repositories/role.repository';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import { TenantAccessService } from '../../tenancy/application/tenant-access.service';
import { SessionRepository } from '../domain/session';
import { TokenService } from './contracts/token-service';

@Injectable()
export class AuthenticationService {
  constructor(
    private readonly tokens: TokenService,
    private readonly sessions: SessionRepository,
    private readonly users: UserRepository,
    private readonly tenantAccess: TenantAccessService,
    private readonly platformRoles: PlatformRoleRepository,
  ) {}

  /**
   * Everything is re-read on every request. Revoking a session, removing a member, changing a role
   * or suspending a tenant therefore takes effect at once, not when the access token expires.
   */
  async authenticate(accessToken: string | undefined): Promise<AuthContext> {
    const claims = accessToken ? await this.tokens.verifyAccess(accessToken) : null;
    if (!claims) throw unauthenticated();

    const [session, user] = await Promise.all([
      this.sessions.findActive(claims.sessionId, new Date()),
      this.users.findById(claims.userId),
    ]);
    if (!session || session.userId !== claims.userId) throw unauthenticated();
    if (user?.status !== 'active') throw unauthenticated();

    // An old token must not act in the tenant that was selected after it was issued.
    if (session.activeTenantId !== claims.tenantId) {
      throw new DomainError(
        'unauthenticated',
        'TENANT_CONTEXT_CHANGED',
        'The selected organization changed; refresh the session',
      );
    }

    const isPlatformUser = user.platformRoleIds.length > 0;
    const tenant =
      session.activeTenantId && !isPlatformUser
        ? await this.tenantAccess.resolve(user.id, session.activeTenantId)
        : null;
    const roles =
      user.emailVerified && isPlatformUser
        ? await this.platformRoles.findByIds(user.platformRoleIds)
        : [];
    return {
      userId: user.id,
      sessionId: session.id,
      email: user.email,
      emailVerified: user.emailVerified,
      isPlatformUser,
      tenant,
      platformPermissions: new Set(roles.flatMap((role) => role.permissions)),
    };
  }
}
