import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { OWNER_ROLE_KEY } from '../../access-control/domain/constants/permission-catalog';
import type { Membership } from '../../access-control/domain/entities/membership';
import type { Role } from '../../access-control/domain/entities/role';
import { TenantMembershipRepository } from '../../access-control/domain/repositories/membership.repository';
import { TenantRoleRepository } from '../../access-control/domain/repositories/role.repository';
import { AuditLog } from '../../audit/domain/audit-log';
import type { User } from '../../identity/domain/entities/user';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import { TenantRepository } from '../domain/repositories/tenant.repository';
import { auditEntry, type TenantActor } from './actor';
import { requireRoles } from './role-lookup';
import { assertCanManage } from './role-policy';

export interface Member extends Membership {
  readonly user: Pick<User, 'email' | 'displayName'> | null;
}

@Injectable()
export class MemberService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly tenants: TenantRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly roles: TenantRoleRepository,
    private readonly users: UserRepository,
    private readonly audit: AuditLog,
  ) {}

  async page(
    scope: TenantScope,
    query: PageQuery<'createdAt'>,
    status?: Membership['status'],
  ): Promise<Page<Member>> {
    const page = await this.memberships.page(scope, query, status);
    const users = await this.users.findByIds(page.items.map(({ userId }) => userId));
    const byId = new Map(users.map((user) => [user.id, user]));
    const items = page.items.map((item) => ({ ...item, user: byId.get(item.userId) ?? null }));
    return { ...page, items };
  }

  setRoles(actor: TenantActor, memberId: string, roleIds: readonly string[]): Promise<void> {
    const { scope } = actor.tenant;
    return this.changeMember(actor, memberId, async (wasOwner) => {
      const next = await requireRoles(this.roles, scope, roleIds);
      assertCanManage(actor.tenant, next);
      const ids = next.map(({ id }) => id);
      const losesOwner = wasOwner && !next.some(({ key }) => key === OWNER_ROLE_KEY);
      if (losesOwner) await this.assertAnotherOwner(scope);
      await this.memberships.setRoles(scope, memberId, ids);
      await this.audit.recordTenant(
        scope,
        auditEntry(actor, 'member.roles-changed', 'membership', memberId, { roleIds: ids }),
      );
    });
  }

  remove(actor: TenantActor, memberId: string): Promise<void> {
    const { scope } = actor.tenant;
    return this.changeMember(actor, memberId, async (wasOwner) => {
      if (wasOwner) await this.assertAnotherOwner(scope);
      await this.memberships.revoke(scope, memberId);
      await this.audit.recordTenant(
        scope,
        auditEntry(actor, 'member.removed', 'membership', memberId),
      );
    });
  }

  private changeMember(
    actor: TenantActor,
    memberId: string,
    change: (wasOwner: boolean) => Promise<void>,
  ): Promise<void> {
    const { scope } = actor.tenant;
    return this.transactions.run(async () => {
      await this.tenants.lockOwnership(scope);
      const member = await this.memberships.findById(scope, memberId);
      if (member?.status !== 'active') throw notFound('Member');
      const current: Role[] = await this.roles.findByIds(scope, member.roleIds);
      assertCanManage(actor.tenant, current);
      await change(current.some(({ key }) => key === OWNER_ROLE_KEY));
    });
  }

  private async assertAnotherOwner(scope: TenantScope): Promise<void> {
    const owner = await this.roles.findByKey(scope, OWNER_ROLE_KEY);
    const owners = owner ? await this.memberships.countActiveWithRole(scope, owner.id) : 0;
    if (owners <= 1) throw conflict('LAST_OWNER', 'An organization needs at least one owner');
  }
}
