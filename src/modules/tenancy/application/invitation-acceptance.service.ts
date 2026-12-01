import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../core/contracts/domain-error';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { hashToken } from '../../../core/security/one-time-token';
import { auditEntry, type Actor } from '../../../core/tenancy/actor';
import { issueTenantScope } from '../../../core/tenancy/tenant-scope';
import { OWNER_ROLE_KEY } from '../../access-control/domain/constants/permission-catalog';
import { TenantMembershipRepository } from '../../access-control/domain/repositories/membership.repository';
import { AuditLog } from '../../audit/domain/audit-log';
import type { Invitation, Tenant } from '../domain/entities/tenant';
import { InvitationRepository, TenantRepository } from '../domain/repositories/tenant.repository';
import { GrantLookup, toAssignments } from './grant-lookup.service';

const invalid = () =>
  new DomainError('validation', 'INVITATION_INVALID', 'The invitation is invalid or has expired');

@Injectable()
export class InvitationAcceptanceService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly invitations: InvitationRepository,
    private readonly tenants: TenantRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly grants: GrantLookup,
    private readonly audit: AuditLog,
  ) {}

  /** What the holder of the secret token may know before accepting. */
  async preview(token: string): Promise<{ invitation: Invitation; tenant: Tenant }> {
    const invitation = await this.invitations.findPendingByToken(hashToken(token), new Date());
    const tenant = invitation && (await this.tenants.findById(invitation.tenantId));
    if (!invitation || tenant?.status !== 'active') throw invalid();
    return { invitation, tenant };
  }

  /** Needs the secret token, the invited address and proof that the user owns that address. */
  accept(token: string, actor: Actor): Promise<Tenant> {
    return this.transactions.run(() => this.acceptInTransaction(token, actor));
  }

  /** For callers that already run a transaction. */
  async acceptInTransaction(token: string, actor: Actor): Promise<Tenant> {
    const { invitation, tenant } = await this.preview(token);
    if (invitation.email !== actor.email || !actor.emailVerified) throw invalid();
    // A platform account must never gain access to a company.
    if (actor.isPlatformUser) throw invalid();

    const scope = issueTenantScope(invitation.tenantId);
    if (!(await this.invitations.close(scope, invitation.id, 'accepted'))) throw invalid();
    const existing = await this.memberships.findByUser(scope, actor.userId);
    // An old invitation must not replace roles that were assigned since.
    if (existing?.status !== 'active') {
      const grants = await this.grants.require(scope, invitation.assignments);
      await this.memberships.activate(scope, actor.userId, toAssignments(grants));
      if (grants.some(({ role }) => role.key === OWNER_ROLE_KEY)) {
        await this.tenants.markOwnerAssigned(scope, new Date());
      }
    }
    await this.audit.recordTenant(
      scope,
      auditEntry(actor, 'invitation.accepted', 'invitation', invitation.id),
    );
    return tenant;
  }
}
