import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import { unauthenticated } from '../../core/contracts/domain-error';
import type { TenantAccess } from '../../core/tenancy/tenant-access';
import type { AppRequest, AuthContext } from '../types/authenticated-request';

export type AccessRule =
  | { level: 'public' }
  | { level: 'user' }
  | { level: 'tenant'; permission: string }
  | { level: 'location'; permission: string }
  | { level: 'platform'; permission: string };

export const ACCESS_RULE = 'access-rule';

/** Every route must carry exactly one of these five; the guard rejects routes without one. */
export const Public = () => SetMetadata(ACCESS_RULE, { level: 'public' } satisfies AccessRule);
export const Authenticated = () => SetMetadata(ACCESS_RULE, { level: 'user' } satisfies AccessRule);
export const RequireTenantPermission = (permission: string) =>
  SetMetadata(ACCESS_RULE, { level: 'tenant', permission } satisfies AccessRule);
/** Needs the permission at one location at least. The service narrows down what is accessible. */
export const RequireLocationPermission = (permission: string) =>
  SetMetadata(ACCESS_RULE, { level: 'location', permission } satisfies AccessRule);
export const RequirePlatformPermission = (permission: string) =>
  SetMetadata(ACCESS_RULE, { level: 'platform', permission } satisfies AccessRule);

export const AUTH_RATE_LIMITED = 'auth-rate-limited';
export const AuthRateLimited = () => SetMetadata(AUTH_RATE_LIMITED, true);

/** Exports and imports that read or write many records: a tighter limit per client and route. */
export const EXPENSIVE_RATE_LIMITED = 'expensive-rate-limited';
export const ExpensiveRateLimited = () => SetMetadata(EXPENSIVE_RATE_LIMITED, true);

const authOf = (context: ExecutionContext): AuthContext => {
  const { auth } = context.switchToHttp().getRequest<AppRequest>();
  if (!auth) throw unauthenticated();
  return auth;
};

export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext) =>
  authOf(context),
);

export const CurrentTenant = createParamDecorator(
  (_: unknown, context: ExecutionContext): TenantAccess => {
    const { tenant } = authOf(context);
    if (!tenant) throw unauthenticated();
    return tenant;
  },
);

export interface RequestMeta {
  requestId: string;
  ip: string;
  userAgent: string;
}

export const ReqMeta = createParamDecorator(
  (_: unknown, context: ExecutionContext): RequestMeta => {
    const request = context.switchToHttp().getRequest<AppRequest>();
    return {
      requestId: request.id,
      ip: request.ip ?? '',
      userAgent: (request.headers['user-agent'] ?? '').slice(0, 256),
    };
  },
);
