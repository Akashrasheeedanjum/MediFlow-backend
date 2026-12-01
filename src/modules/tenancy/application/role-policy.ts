import { forbidden } from '../../../core/contracts/domain-error';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { OWNER_ROLE_KEY } from '../../access-control/domain/constants/permission-catalog';
import type { Role } from '../../access-control/domain/entities/role';

const exceeds = () =>
  forbidden('PRIVILEGE_EXCEEDED', 'You cannot manage access that exceeds your own');

export function assertHolds(actor: TenantAccess, permissions: readonly string[]): void {
  if (actor.isOwner) return;
  if (!permissions.every((permission) => actor.permissions.has(permission))) throw exceeds();
}

/** Nobody can grant, edit or take away more than they hold, and only owners manage owners. */
export function assertCanManage(actor: TenantAccess, roles: readonly Role[]): void {
  for (const role of roles) {
    if (role.key === OWNER_ROLE_KEY && !actor.isOwner) throw exceeds();
    assertHolds(actor, role.permissions);
  }
}
