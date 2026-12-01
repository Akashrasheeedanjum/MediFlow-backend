import type { Page, PageQuery } from '../../../../core/contracts/pagination';
import type { TenantScope } from '../../../../core/tenancy/tenant-scope';
import type { Invitation, NewInvitation, NewTenant, Tenant } from '../entities/tenant';

/** The tenant registry itself. Contains no tenant-owned data. */
export abstract class TenantRepository {
  /** Throws a conflict when the slug is taken. */
  abstract create(input: NewTenant): Promise<Tenant>;
  abstract findById(id: string): Promise<Tenant | null>;
  abstract findByIds(ids: readonly string[]): Promise<Tenant[]>;
  abstract page(
    query: PageQuery<'createdAt' | 'name'>,
    status?: Tenant['status'],
  ): Promise<Page<Tenant>>;
  /** Null when an owner has already joined. */
  abstract setAdminEmailIfUnowned(id: string, email: string): Promise<Tenant | null>;
  abstract markOwnerAssigned(scope: TenantScope, now: Date): Promise<void>;
  abstract setStatus(id: string, status: Tenant['status']): Promise<Tenant | null>;
  /**
   * Call inside a transaction before counting owners. It makes concurrent owner changes conflict,
   * so two requests cannot each remove "the other" owner.
   */
  abstract lockOwnership(scope: TenantScope): Promise<void>;
}

export abstract class InvitationRepository {
  abstract revokeAllPending(scope: TenantScope): Promise<void>;
  abstract page(scope: TenantScope, query: PageQuery<'createdAt'>): Promise<Page<Invitation>>;
  /** Replaces a pending invitation for the same email. */
  abstract replacePending(scope: TenantScope, input: NewInvitation): Promise<Invitation>;
  /** Moves one invitation from pending to the given status. False when it was not pending. */
  abstract close(scope: TenantScope, id: string, status: 'accepted' | 'revoked'): Promise<boolean>;
  /** The secret token identifies the invitation, so this lookup has no tenant scope. */
  abstract findPendingByToken(tokenHash: string, now: Date): Promise<Invitation | null>;
}
