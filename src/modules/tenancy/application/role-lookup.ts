import { DomainError } from '../../../core/contracts/domain-error';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Role } from '../../access-control/domain/entities/role';
import type { TenantRoleRepository } from '../../access-control/domain/repositories/role.repository';

/** Ids from another tenant are simply not found here. */
export async function requireRoles(
  repository: TenantRoleRepository,
  scope: TenantScope,
  ids: readonly string[],
): Promise<Role[]> {
  const unique = [...new Set(ids)];
  const roles = await repository.findByIds(scope, unique);
  if (unique.length === 0 || roles.length !== unique.length) {
    throw new DomainError('validation', 'ROLE_NOT_FOUND', 'One or more roles do not exist');
  }
  return roles;
}
