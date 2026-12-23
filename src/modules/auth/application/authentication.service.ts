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

    // Read together with the session and the user, so a request waits for one round of database
    // reads instead of several. It is used only after the checks below confirm that it belongs to
    // this user, this session's tenant and a user who is not a platform user; otherwise discarded.
    const speculativeTenant = claims.tenantId
      ? this.tenantAccess.resolve(claims.userId, claims.tenantId)
      : null;
    speculativeTenant?.catch(() => undefined);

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
    // session.activeTenantId equals claims.tenantId here, and user.id equals claims.userId.
    const [tenant, roles] = await Promise.all([
      session.activeTenantId && !isPlatformUser && speculativeTenant
        ? speculativeTenant
        : Promise.resolve(null),
      user.emailVerified && isPlatformUser
        ? this.platformRoles.findByIds(user.platformRoleIds)
        : Promise.resolve([]),
    ]);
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
