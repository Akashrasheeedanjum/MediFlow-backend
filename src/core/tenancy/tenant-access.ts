import type { TenantScope } from './tenant-scope';

const NONE: ReadonlySet<string> = new Set();

export interface TenantAccess {
  readonly scope: TenantScope;
  readonly membershipId: string;
  readonly isOwner: boolean;
  /** Permissions in the whole company. */
  readonly permissions: ReadonlySet<string>;
  /** Further permissions at single active locations. */
  readonly locations: ReadonlyMap<string, ReadonlySet<string>>;
}

export function holdsAt(
  access: TenantAccess,
  permission: string,
  locationId: string | null,
): boolean {
  if (access.permissions.has(permission)) return true;
  return locationId !== null && (access.locations.get(locationId) ?? NONE).has(permission);
}

export const holdsAnywhere = (access: TenantAccess, permission: string): boolean =>
  access.permissions.has(permission) ||
  [...access.locations.values()].some((permissions) => permissions.has(permission));
