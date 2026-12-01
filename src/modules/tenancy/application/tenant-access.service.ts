import { Injectable } from '@nestjs/common';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { issueTenantScope } from '../../../core/tenancy/tenant-scope';
import { OWNER_ROLE_KEY } from '../../access-control/domain/constants/permission-catalog';
import { MembershipDirectory } from '../../access-control/domain/repositories/membership.repository';
import { TenantRoleRepository } from '../../access-control/domain/repositories/role.repository';
import { TenantRepository } from '../domain/repositories/tenant.repository';

@Injectable()
export class TenantAccessService {
  constructor(
    private readonly directory: MembershipDirectory,
    private readonly tenants: TenantRepository,
    private readonly roles: TenantRoleRepository,
  ) {}

  /** Null unless the user is an active member of an active tenant. */
  async resolve(userId: string, tenantId: string): Promise<TenantAccess | null> {
    const membership = await this.directory.findActive(userId, tenantId);
    if (!membership) return null;
    const tenant = await this.tenants.findById(membership.tenantId);
    if (tenant?.status !== 'active') return null;

    const scope = issueTenantScope(membership.tenantId);
    const roles = await this.roles.findByIds(scope, membership.roleIds);
    return {
      scope,
      membershipId: membership.id,
      isOwner: roles.some((role) => role.key === OWNER_ROLE_KEY),
      permissions: new Set(roles.flatMap((role) => role.permissions)),
    };
  }
}
