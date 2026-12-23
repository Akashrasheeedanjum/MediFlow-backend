import { Injectable } from '@nestjs/common';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { issueTenantScope } from '../../../core/tenancy/tenant-scope';
import { OWNER_ROLE_KEY } from '../../access-control/domain/constants/permission-catalog';
import { MembershipDirectory } from '../../access-control/domain/repositories/membership.repository';
import { LocationRepository } from '../../organization/domain/location';
import { TenantRepository } from '../domain/repositories/tenant.repository';
import { GrantLookup } from './grant-lookup.service';

@Injectable()
export class TenantAccessService {
  constructor(
    private readonly directory: MembershipDirectory,
    private readonly tenants: TenantRepository,
    private readonly grants: GrantLookup,
    private readonly locations: LocationRepository,
  ) {}

  /** Null unless the user is an active member of an active tenant. */
  async resolve(userId: string, tenantId: string): Promise<TenantAccess | null> {
    // Runs on every authenticated request, so independent reads go out together: two database
    // round trips instead of four.
    const [membership, tenant] = await Promise.all([
      this.directory.findActive(userId, tenantId),
      this.tenants.findById(tenantId),
    ]);
    if (!membership || membership.tenantId !== tenantId) return null;
    if (tenant?.status !== 'active') return null;

    const scope = issueTenantScope(membership.tenantId);
    const hasLocal = membership.assignments.some(({ locationId }) => locationId !== null);
    const [grants, activeIds] = await Promise.all([
      this.grants.find(scope, membership.assignments),
      hasLocal ? this.locations.findActiveIds(scope) : Promise.resolve([] as string[]),
    ]);
    const companyWide = grants.filter(({ locationId }) => locationId === null);
    const local = grants.filter(({ locationId }) => locationId !== null);
    const active = new Set(activeIds);

    const locations = new Map<string, Set<string>>();
    for (const { role, locationId } of local) {
      if (!locationId || !active.has(locationId)) continue;
      const permissions = locations.get(locationId) ?? new Set<string>();
      role.permissions.forEach((permission) => permissions.add(permission));
      locations.set(locationId, permissions);
    }
    return {
      scope,
      membershipId: membership.id,
      isOwner: companyWide.some(({ role }) => role.key === OWNER_ROLE_KEY),
      permissions: new Set(companyWide.flatMap(({ role }) => role.permissions)),
      locations,
    };
  }
}
