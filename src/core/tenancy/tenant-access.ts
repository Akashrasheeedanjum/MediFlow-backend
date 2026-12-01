import type { TenantScope } from './tenant-scope';

export interface TenantAccess {
  readonly scope: TenantScope;
  readonly membershipId: string;
  readonly isOwner: boolean;
  readonly permissions: ReadonlySet<string>;
}
