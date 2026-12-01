import { Injectable } from '@nestjs/common';
import { conflict, DomainError, forbidden, notFound } from '../../../core/contracts/domain-error';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import {
  OWNER_ROLE_KEY,
  type PermissionDefinition,
} from '../../access-control/domain/constants/permission-catalog';
import type { Role, RoleInput } from '../../access-control/domain/entities/role';
import { TenantMembershipRepository } from '../../access-control/domain/repositories/membership.repository';
import {
  PermissionRepository,
  TenantRoleRepository,
} from '../../access-control/domain/repositories/role.repository';
import { AuditLog } from '../../audit/domain/audit-log';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { assertCanManage, assertHolds } from './role-policy';

@Injectable()
export class RoleService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly roles: TenantRoleRepository,
    private readonly permissions: PermissionRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly audit: AuditLog,
  ) {}

  list(scope: TenantScope): Promise<Role[]> {
    return this.roles.list(scope);
  }

  listPermissions(): Promise<PermissionDefinition[]> {
    return this.permissions.listTenantPermissions();
  }

  async create(actor: TenantActor, input: RoleInput): Promise<Role> {
    const { scope } = actor.tenant;
    await this.assertAssignable(actor, input.permissions);
    return this.transactions.run(async () => {
      const role = await this.roles.create(scope, input);
      await this.record(actor, 'role.created', role);
      return role;
    });
  }

  async update(
    actor: TenantActor,
    id: string,
    changes: Pick<RoleInput, 'name' | 'permissions'>,
  ): Promise<Role> {
    const { scope } = actor.tenant;
    await this.assertAssignable(actor, changes.permissions);
    return this.transactions.run(async () => {
      await this.requireEditable(actor, id);
      const role = await this.roles.update(scope, id, changes);
      if (!role) throw notFound('Role');
      await this.record(actor, 'role.updated', role);
      return role;
    });
  }

  delete(actor: TenantActor, id: string): Promise<void> {
    const { scope } = actor.tenant;
    return this.transactions.run(async () => {
      const role = await this.requireEditable(actor, id);
      if ((await this.memberships.countActiveWithRole(scope, id)) > 0) {
        throw conflict('ROLE_IN_USE', 'Remove this role from its members first');
      }
      await this.roles.delete(scope, id);
      await this.record(actor, 'role.deleted', role);
    });
  }

  /** Platform permissions can never enter a tenant role. */
  private async assertAssignable(actor: TenantActor, permissions: readonly string[]) {
    const known = new Set((await this.listPermissions()).map(({ key }) => key));
    if (!permissions.every((permission) => known.has(permission))) {
      throw new DomainError('validation', 'PERMISSION_UNKNOWN', 'Unknown permission');
    }
    assertHolds(actor.tenant, permissions);
  }

  private async requireEditable(actor: TenantActor, id: string): Promise<Role> {
    const role = await this.roles.findById(actor.tenant.scope, id);
    if (!role) throw notFound('Role');
    if (role.key === OWNER_ROLE_KEY) {
      throw forbidden('ROLE_LOCKED', 'The owner role cannot be changed');
    }
    assertCanManage(actor.tenant, [{ role, locationId: null }]);
    return role;
  }

  private record(actor: TenantActor, action: string, role: Role): Promise<void> {
    const metadata = { permissions: role.permissions };
    return this.audit.recordTenant(
      actor.tenant.scope,
      auditEntry(actor, action, 'role', role.id, metadata),
    );
  }
}
