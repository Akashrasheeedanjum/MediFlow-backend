import type { TenantScope } from '../../../../core/tenancy/tenant-scope';
import type { PermissionDefinition } from '../constants/permission-catalog';
import type { Role, RoleInput } from '../entities/role';

export abstract class TenantRoleRepository {
  abstract list(scope: TenantScope): Promise<Role[]>;
  abstract findById(scope: TenantScope, id: string): Promise<Role | null>;
  abstract findByIds(scope: TenantScope, ids: readonly string[]): Promise<Role[]>;
  abstract findByKey(scope: TenantScope, key: string): Promise<Role | null>;
  /** Throws a conflict when the key is taken in this tenant. */
  abstract create(scope: TenantScope, input: RoleInput): Promise<Role>;
  abstract update(
    scope: TenantScope,
    id: string,
    changes: Pick<RoleInput, 'name' | 'permissions'>,
  ): Promise<Role | null>;
  abstract delete(scope: TenantScope, id: string): Promise<boolean>;
}

/** Platform roles and catalog maintenance. Never reads tenant roles. */
export abstract class PlatformRoleRepository {
  abstract findByIds(ids: readonly string[]): Promise<Role[]>;
  abstract upsert(input: RoleInput): Promise<Role>;
}

export abstract class PermissionRepository {
  abstract sync(catalog: readonly PermissionDefinition[]): Promise<void>;
  abstract listTenantPermissions(): Promise<PermissionDefinition[]>;
}
