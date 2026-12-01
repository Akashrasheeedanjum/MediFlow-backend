import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS_RULE, type AccessRule } from '../../../../common/decorators/access.decorators';
import type { AppRequest } from '../../../../common/types/authenticated-request';
import { conflict, forbidden } from '../../../../core/contracts/domain-error';
import { holdsAnywhere } from '../../../../core/tenancy/tenant-access';
import { AuthenticationService } from '../../application/authentication.service';
import { AuthCookies } from '../cookies';

const denied = () => forbidden('PERMISSION_DENIED', 'You do not have permission to do this');

/**
 * Browser tabs share cookies, so a tab can still show one tenant after another tab selected the
 * next. Clients send the tenant they are showing. It is only compared, never used to choose one.
 */
function assertExpectedTenant(request: AppRequest, tenantId: string): void {
  const expected = request.headers['x-expected-tenant'];
  if (expected !== undefined && expected !== tenantId) {
    throw conflict('TENANT_MISMATCH', 'Another organization was selected in the meantime');
  }
}

/** Global and deny-by-default: a route that declares no access rule is closed. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authentication: AuthenticationService,
    private readonly cookies: AuthCookies,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.get<AccessRule | undefined>(ACCESS_RULE, context.getHandler());
    if (!rule) throw denied();
    if (rule.level === 'public') return true;

    const request = context.switchToHttp().getRequest<AppRequest>();
    const auth = await this.authentication.authenticate(this.cookies.read(request, 'access'));
    request.auth = auth;

    switch (rule.level) {
      case 'user':
        return true;
      case 'tenant':
      case 'location': {
        if (!auth.tenant) throw forbidden('TENANT_REQUIRED', 'Select an organization first');
        assertExpectedTenant(request, auth.tenant.scope.tenantId);
        const allowed =
          rule.level === 'tenant'
            ? auth.tenant.permissions.has(rule.permission)
            : holdsAnywhere(auth.tenant, rule.permission);
        if (!allowed) throw denied();
        return true;
      }
      case 'platform':
        if (!auth.platformPermissions.has(rule.permission)) throw denied();
        return true;
    }
  }
}
