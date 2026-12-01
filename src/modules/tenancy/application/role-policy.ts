import { forbidden } from '../../../core/contracts/domain-error';
import { holdsAt, type TenantAccess } from '../../../core/tenancy/tenant-access';
import { OWNER_ROLE_KEY } from '../../access-control/domain/constants/permission-catalog';
import type { Grant } from '../../access-control/domain/entities/membership';

const exceeds = () =>
  forbidden('PRIVILEGE_EXCEEDED', 'You cannot manage access that exceeds your own');

export function assertHolds(
  actor: TenantAccess,
  permissions: readonly string[],
  locationId: string | null = null,
): void {
  if (actor.isOwner) return;
  if (!permissions.every((permission) => holdsAt(actor, permission, locationId))) throw exceeds();
}

/** Nobody can grant, edit or take away more than they hold there. Only owners manage owners. */
export function assertCanManage(actor: TenantAccess, grants: readonly Grant[]): void {
  for (const { role, locationId } of grants) {
    if (role.key === OWNER_ROLE_KEY && !actor.isOwner) throw exceeds();
    assertHolds(actor, role.permissions, locationId);
  }
}
