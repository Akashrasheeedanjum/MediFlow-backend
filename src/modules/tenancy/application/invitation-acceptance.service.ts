import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../core/contracts/domain-error';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { hashToken } from '../../../core/security/one-time-token';
import { issueTenantScope } from '../../../core/tenancy/tenant-scope';
import { TenantMembershipRepository } from '../../access-control/domain/repositories/membership.repository';
import { TenantRoleRepository } from '../../access-control/domain/repositories/role.repository';
import { AuditLog } from '../../audit/domain/audit-log';
import type { Tenant } from '../domain/entities/tenant';
import { InvitationRepository, TenantRepository } from '../domain/repositories/tenant.repository';
import { auditEntry, type Actor } from './actor';
import { requireRoles } from './role-lookup';

const invalid = () =>
  new DomainError('validation', 'INVITATION_INVALID', 'The invitation is invalid or has expired');

@Injectable()
export class InvitationAcceptanceService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly invitations: InvitationRepository,
    private readonly tenants: TenantRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly roles: TenantRoleRepository,
    private readonly audit: AuditLog,
  ) {}

  /** Needs the secret token, the invited address and proof that the user owns that address. */
  accept(token: string, actor: Actor): Promise<Tenant> {
    return this.transactions.run(async () => {
      const invitation = await this.invitations.findPendingByToken(hashToken(token), new Date());
      if (!invitation || invitation.email !== actor.email || !actor.emailVerified) throw invalid();
      const tenant = await this.tenants.findById(invitation.tenantId);
      if (tenant?.status !== 'active') throw invalid();

      const scope = issueTenantScope(invitation.tenantId);
      if (!(await this.invitations.close(scope, invitation.id, 'accepted'))) throw invalid();
      const existing = await this.memberships.findByUser(scope, actor.userId);
      // An old invitation must not replace roles that were assigned since.
      if (existing?.status !== 'active') {
        const roles = await requireRoles(this.roles, scope, invitation.roleIds);
        const roleIds = roles.map(({ id }) => id);
        await this.memberships.activate(scope, actor.userId, roleIds);
      }
      await this.audit.recordTenant(
        scope,
        auditEntry(actor, 'invitation.accepted', 'invitation', invitation.id),
      );
      return tenant;
    });
  }
}
