import { Injectable } from '@nestjs/common';
import { issueTenantScope } from '../../../core/tenancy/tenant-scope';
import {
  OWNER_ROLE_KEY,
  PERMISSION_CATALOG,
  PLATFORM_PERMISSIONS,
  SUPER_ADMIN_ROLE_KEY,
  TENANT_PERMISSIONS,
} from '../../access-control/domain/constants/permission-catalog';
import type { Role } from '../../access-control/domain/entities/role';
import {
  PermissionRepository,
  PlatformRoleRepository,
  TenantRoleRepository,
} from '../../access-control/domain/repositories/role.repository';
import { TenantRepository } from '../domain/repositories/tenant.repository';

const PAGE_SIZE = 100;

/** Idempotent reference data. Run after every deployment that changes the permission catalog. */
@Injectable()
export class AccessCatalogService {
  constructor(
    private readonly permissions: PermissionRepository,
    private readonly platformRoles: PlatformRoleRepository,
    private readonly tenants: TenantRepository,
    private readonly roles: TenantRoleRepository,
  ) {}

  async seed(): Promise<void> {
    await this.permissions.sync(PERMISSION_CATALOG);
    await this.ensureSuperAdminRole();
    await this.grantNewPermissionsToOwners();
  }

  ensureSuperAdminRole(): Promise<Role> {
    return this.platformRoles.upsert({
      key: SUPER_ADMIN_ROLE_KEY,
      name: 'Platform Super Admin',
      permissions: PLATFORM_PERMISSIONS,
    });
  }

  /** Owners always hold every tenant permission. Other roles belong to the tenant and stay as is. */
  private async grantNewPermissionsToOwners(): Promise<void> {
    for (let page = 1; ; page++) {
      const { items } = await this.tenants.page({
        page,
        limit: PAGE_SIZE,
        sortBy: 'createdAt',
        sortOrder: 'asc',
      });
      for (const { id } of items) {
        const scope = issueTenantScope(id);
        const owner = await this.roles.findByKey(scope, OWNER_ROLE_KEY);
        if (!owner) continue;
        await this.roles.update(scope, owner.id, {
          name: owner.name,
          permissions: TENANT_PERMISSIONS,
        });
      }
      if (items.length < PAGE_SIZE) return;
    }
  }
}
