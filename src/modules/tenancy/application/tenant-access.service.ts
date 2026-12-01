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
    const membership = await this.directory.findActive(userId, tenantId);
    if (!membership) return null;
    const tenant = await this.tenants.findById(membership.tenantId);
    if (tenant?.status !== 'active') return null;

    const scope = issueTenantScope(membership.tenantId);
    const grants = await this.grants.find(scope, membership.assignments);
    const companyWide = grants.filter(({ locationId }) => locationId === null);
    const local = grants.filter(({ locationId }) => locationId !== null);
    const active = new Set(local.length > 0 ? await this.locations.findActiveIds(scope) : []);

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
