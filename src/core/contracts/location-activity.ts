import type { TenantScope } from '../tenancy/tenant-scope';

/**
 * Asked by the organization module before a location is deactivated, inside that transaction.
 * The inventory implements it: it refuses while the location holds stock or has open transfers
 * (as source or destination), and writes the location's guard, so that a stock operation running
 * at the same moment conflicts with the deactivation (rule R3).
 */
export abstract class LocationActivity {
  abstract assertCanDeactivate(scope: TenantScope, locationId: string): Promise<void>;
}
