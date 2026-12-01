import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../core/contracts/domain-error';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { OWNER_ROLE_KEY } from '../../access-control/domain/constants/permission-catalog';
import type { Grant, RoleAssignment } from '../../access-control/domain/entities/membership';
import { TenantRoleRepository } from '../../access-control/domain/repositories/role.repository';
import { LocationRepository } from '../../organization/domain/location';

const invalid = (code: string, message: string) => new DomainError('validation', code, message);

@Injectable()
export class GrantLookup {
  constructor(
    private readonly roles: TenantRoleRepository,
    private readonly locations: LocationRepository,
  ) {}

  /** Skips what no longer exists. For reading what someone has. */
  async find(scope: TenantScope, assignments: readonly RoleAssignment[]): Promise<Grant[]> {
    const ids = [...new Set(assignments.map(({ roleId }) => roleId))];
    const byId = new Map((await this.roles.findByIds(scope, ids)).map((role) => [role.id, role]));
    return assignments.flatMap(({ roleId, locationId }) => {
      const role = byId.get(roleId);
      return role ? [{ role, locationId }] : [];
    });
  }

  /** Everything must exist in this company. Ids of another company are simply not found. */
  async require(scope: TenantScope, assignments: readonly RoleAssignment[]): Promise<Grant[]> {
    const unique = [
      ...new Map(assignments.map((a) => [`${a.roleId}@${a.locationId ?? ''}`, a])).values(),
    ];
    const grants = await this.find(scope, unique);
    if (unique.length === 0 || grants.length !== unique.length) {
      throw invalid('ROLE_NOT_FOUND', 'One or more roles do not exist');
    }
    const locationIds = [...new Set(unique.flatMap(({ locationId }) => locationId ?? []))];
    const known = await this.locations.countExisting(scope, locationIds);
    if (known !== locationIds.length) {
      throw invalid('LOCATION_NOT_FOUND', 'One or more locations do not exist');
    }
    if (grants.some(({ role, locationId }) => role.key === OWNER_ROLE_KEY && locationId)) {
      throw invalid('OWNER_IS_COMPANY_WIDE', 'The owner role applies to the whole company');
    }
    return grants;
  }
}

export const toAssignments = (grants: readonly Grant[]): RoleAssignment[] =>
  grants.map(({ role, locationId }) => ({ roleId: role.id, locationId }));
