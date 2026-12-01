import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { OWNER_ROLE_KEY } from '../../access-control/domain/constants/permission-catalog';
import type {
  Grant,
  Membership,
  RoleAssignment,
} from '../../access-control/domain/entities/membership';
import { TenantMembershipRepository } from '../../access-control/domain/repositories/membership.repository';
import { TenantRoleRepository } from '../../access-control/domain/repositories/role.repository';
import { AuditLog } from '../../audit/domain/audit-log';
import type { User } from '../../identity/domain/entities/user';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import { EmployeeRepository } from '../../organization/domain/employee';
import { TenantRepository } from '../domain/repositories/tenant.repository';
import { GrantLookup, toAssignments } from './grant-lookup.service';
import { assertCanManage } from './role-policy';

export interface Member extends Membership {
  readonly user: Pick<User, 'email' | 'displayName'> | null;
}

const hasOwner = (grants: readonly Grant[]) =>
  grants.some(({ role }) => role.key === OWNER_ROLE_KEY);

@Injectable()
export class MemberService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly tenants: TenantRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly roles: TenantRoleRepository,
    private readonly grants: GrantLookup,
    private readonly users: UserRepository,
    private readonly employees: EmployeeRepository,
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

  setAssignments(
    actor: TenantActor,
    memberId: string,
    assignments: readonly RoleAssignment[],
  ): Promise<void> {
    const { scope } = actor.tenant;
    return this.changeMember(actor, memberId, async (wasOwner) => {
      const next = await this.grants.require(scope, assignments);
      assertCanManage(actor.tenant, next);
      if (wasOwner && !hasOwner(next)) await this.assertAnotherOwner(scope);
      await this.memberships.setAssignments(scope, memberId, toAssignments(next));
      const summary = next.map(({ role, locationId }) => `${role.key}@${locationId ?? 'company'}`);
      await this.audit.recordTenant(
        scope,
        auditEntry(actor, 'member.roles-changed', 'membership', memberId, { roles: summary }),
      );
    });
  }

  remove(actor: TenantActor, memberId: string): Promise<void> {
    const { scope } = actor.tenant;
    return this.changeMember(actor, memberId, async (wasOwner) => {
      if (wasOwner) await this.assertAnotherOwner(scope);
      await this.memberships.revoke(scope, memberId);
      await this.employees.unlinkMember(scope, memberId);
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
      const current = await this.grants.find(scope, member.assignments);
      assertCanManage(actor.tenant, current);
      await change(hasOwner(current));
    });
  }

  private async assertAnotherOwner(scope: TenantScope): Promise<void> {
    const owner = await this.roles.findByKey(scope, OWNER_ROLE_KEY);
    const owners = owner ? await this.memberships.countActiveWithRole(scope, owner.id) : 0;
    if (owners <= 1) throw conflict('LAST_OWNER', 'An organization needs at least one owner');
  }
}
