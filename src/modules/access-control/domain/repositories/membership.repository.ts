import type { Page, PageQuery } from '../../../../core/contracts/pagination';
import type { TenantScope } from '../../../../core/tenancy/tenant-scope';
import type { Membership, RoleAssignment } from '../entities/membership';

export abstract class TenantMembershipRepository {
  abstract page(
    scope: TenantScope,
    query: PageQuery<'createdAt'>,
    status?: Membership['status'],
  ): Promise<Page<Membership>>;
  abstract findById(scope: TenantScope, id: string): Promise<Membership | null>;
  abstract findByUser(scope: TenantScope, userId: string): Promise<Membership | null>;
  /** Creates the membership, or reactivates a revoked one with the given roles. */
  abstract activate(
    scope: TenantScope,
    userId: string,
    assignments: readonly RoleAssignment[],
  ): Promise<Membership>;
  abstract setAssignments(
    scope: TenantScope,
    id: string,
    assignments: readonly RoleAssignment[],
  ): Promise<Membership | null>;
  abstract revoke(scope: TenantScope, id: string): Promise<boolean>;
  abstract countActiveWithRole(scope: TenantScope, roleId: string): Promise<number>;
}

/** Identity-scoped: answers only about the given user's own memberships. */
export abstract class MembershipDirectory {
  abstract findActive(userId: string, tenantId: string): Promise<Membership | null>;
  abstract listActive(userId: string): Promise<Membership[]>;
}
