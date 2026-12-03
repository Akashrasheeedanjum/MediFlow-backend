import { Injectable, Logger } from '@nestjs/common';
import { conflict, notFound } from '../../../core/contracts/domain-error';
import { Mailer } from '../../../core/contracts/mailer';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { createOneTimeToken, hashToken } from '../../../core/security/one-time-token';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { TenantMembershipRepository } from '../../access-control/domain/repositories/membership.repository';
import type { RoleAssignment } from '../../access-control/domain/entities/membership';
import { AuditLog } from '../../audit/domain/audit-log';
import { normalizeEmail } from '../../identity/domain/entities/user';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import type { Invitation } from '../domain/entities/tenant';
import { InvitationRepository } from '../domain/repositories/tenant.repository';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { GrantLookup, toAssignments } from './grant-lookup.service';
import { assertCanManage } from './role-policy';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

@Injectable()
export class InvitationService {
  private readonly logger = new Logger(InvitationService.name);

  constructor(
    private readonly transactions: TransactionRunner,
    private readonly invitations: InvitationRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly grants: GrantLookup,
    private readonly users: UserRepository,
    private readonly mailer: Mailer,
    private readonly audit: AuditLog,
  ) {}

  page(scope: TenantScope, query: PageQuery<'createdAt'>): Promise<Page<Invitation>> {
    return this.invitations.page(scope, query);
  }

  async create(
    actor: TenantActor,
    input: { email: string; assignments: readonly RoleAssignment[] },
  ): Promise<Invitation> {
    const { scope } = actor.tenant;
    const email = normalizeEmail(input.email);
    const grants = await this.grants.require(scope, input.assignments);
    assertCanManage(actor.tenant, grants);

    const user = await this.users.findByEmail(email);
    const membership = user && (await this.memberships.findByUser(scope, user.id));
    if (membership?.status === 'active') {
      throw conflict('ALREADY_MEMBER', 'This person is already a member');
    }

    const token = createOneTimeToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
    const invitation = await this.transactions.run(async () => {
      const created = await this.invitations.replacePending(scope, {
        email,
        assignments: toAssignments(grants),
        tokenHash: hashToken(token),
        expiresAt,
        invitedBy: actor.userId,
      });
      await this.audit.recordTenant(
        scope,
        auditEntry(actor, 'invitation.created', 'invitation', created.id),
      );
      return created;
    });
    try {
      await this.mailer.send({ to: email, template: 'tenant-invitation', token, expiresAt });
    } catch {
      this.logger.error('Sending "tenant-invitation" failed');
    }
    return invitation;
  }

  revoke(actor: TenantActor, id: string): Promise<void> {
    const { scope } = actor.tenant;
    return this.transactions.run(async () => {
      if (!(await this.invitations.close(scope, id, 'revoked'))) throw notFound('Invitation');
      await this.audit.recordTenant(
        scope,
        auditEntry(actor, 'invitation.revoked', 'invitation', id),
      );
    });
  }
}
