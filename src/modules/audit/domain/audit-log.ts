import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';

export interface AuditEntry {
  action: string;
  actorId: string | null;
  targetType: string;
  targetId: string | null;
  requestId: string;
  ip: string;
  /** Identifiers and flags only. Never secrets or free text. */
  metadata?: Record<string, string | number | boolean | readonly string[]>;
}

export interface AuditRecord extends AuditEntry {
  readonly id: string;
  readonly createdAt: Date;
}

/** Append-only. Tenant and platform records never mix. */
export abstract class AuditLog {
  abstract recordTenant(scope: TenantScope, entry: AuditEntry): Promise<void>;
  abstract recordPlatform(entry: AuditEntry): Promise<void>;
  abstract pageTenant(
    scope: TenantScope,
    query: PageQuery<'createdAt'>,
    action?: string,
  ): Promise<Page<AuditRecord>>;
  abstract pagePlatform(query: PageQuery<'createdAt'>, action?: string): Promise<Page<AuditRecord>>;
}
