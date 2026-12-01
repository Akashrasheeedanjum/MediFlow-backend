import { forbidden } from '../../core/contracts/domain-error';
import type { Actor, TenantActor } from '../../core/tenancy/actor';
import type { RequestMeta } from '../decorators/access.decorators';
import type { AuthContext } from '../types/authenticated-request';

export const toActor = (auth: AuthContext, meta: RequestMeta): Actor => ({
  userId: auth.userId,
  email: auth.email,
  emailVerified: auth.emailVerified,
  isPlatformUser: auth.isPlatformUser,
  requestId: meta.requestId,
  ip: meta.ip,
});

export function toTenantActor(auth: AuthContext, meta: RequestMeta): TenantActor {
  if (!auth.tenant) throw forbidden('TENANT_REQUIRED', 'Select an organization first');
  return { ...toActor(auth, meta), tenant: auth.tenant };
}
