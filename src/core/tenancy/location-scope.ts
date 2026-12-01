import { holdsAt, type TenantAccess } from './tenant-access';
import { assertTenantScope, type TenantScope } from './tenant-scope';

const issued = new WeakSet<object>();

/** Proof of where in a company one permission was verified. Branch data needs it. */
export interface LocationScope {
  readonly tenant: TenantScope;
  readonly locationIds: 'all' | readonly string[];
}

export function locationScopeFor(access: TenantAccess, permission: string): LocationScope {
  assertTenantScope(access.scope);
  const scope: LocationScope = Object.freeze({
    tenant: access.scope,
    locationIds: access.permissions.has(permission)
      ? 'all'
      : Object.freeze([...access.locations.keys()].filter((id) => holdsAt(access, permission, id))),
  });
  issued.add(scope);
  return scope;
}

/** The same permission at one location only. Never adds anything: elsewhere the result is empty. */
export function narrowTo(scope: LocationScope, locationId: string): LocationScope {
  assertLocationScope(scope);
  const locationIds = Object.freeze(covers(scope, [locationId]) ? [locationId] : []);
  const narrowed: LocationScope = Object.freeze({ tenant: scope.tenant, locationIds });
  issued.add(narrowed);
  return narrowed;
}

export function assertLocationScope(scope: LocationScope): void {
  if (typeof scope !== 'object' || scope === null || !issued.has(scope)) {
    throw new Error('Branch data was accessed without a verified location scope');
  }
}

export const covers = (scope: LocationScope, locationIds: readonly string[]): boolean =>
  scope.locationIds === 'all' || locationIds.every((id) => scope.locationIds.includes(id));
