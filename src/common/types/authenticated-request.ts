import type { Request } from 'express';
import type { TenantAccess } from '../../core/tenancy/tenant-access';

export interface AuthContext {
  readonly userId: string;
  readonly sessionId: string;
  readonly email: string;
  readonly emailVerified: boolean;
  /** Tenant selected on the session and re-verified for this request. */
  readonly tenant: TenantAccess | null;
  readonly platformPermissions: ReadonlySet<string>;
}

export type AppRequest = Request & { id: string; auth?: AuthContext };
