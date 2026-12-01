import { Injectable, Logger } from '@nestjs/common';
import { conflict, notFound } from '../../../core/contracts/domain-error';
import { Mailer } from '../../../core/contracts/mailer';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { createOneTimeToken, hashToken } from '../../../core/security/one-time-token';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { TenantMembershipRepository } from '../../access-control/domain/repositories/membership.repository';
import { TenantRoleRepository } from '../../access-control/domain/repositories/role.repository';
import { AuditLog } from '../../audit/domain/audit-log';
import { normalizeEmail } from '../../identity/domain/entities/user';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import type { Invitation } from '../domain/entities/tenant';
import { InvitationRepository } from '../domain/repositories/tenant.repository';
import { auditEntry, type TenantActor } from './actor';
import { requireRoles } from './role-lookup';
import { assertCanManage } from './role-policy';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

@Injectable()
export class InvitationService {
  private readonly logger = new Logger(InvitationService.name);

  constructor(
    private readonly transactions: TransactionRunner,
    private readonly invitations: InvitationRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly roles: TenantRoleRepository,
    private readonly users: UserRepository,
    private readonly mailer: Mailer,
    private readonly audit: AuditLog,
  ) {}

  page(scope: TenantScope, query: PageQuery<'createdAt'>): Promise<Page<Invitation>> {
    return this.invitations.page(scope, query);
  }

  async create(
    actor: TenantActor,
    input: { email: string; roleIds: readonly string[] },
  ): Promise<Invitation> {
    const { scope } = actor.tenant;
    const email = normalizeEmail(input.email);
    const roles = await requireRoles(this.roles, scope, input.roleIds);
    assertCanManage(actor.tenant, roles);

    const user = await this.users.findByEmail(email);
    const membership = user && (await this.memberships.findByUser(scope, user.id));
    if (membership?.status === 'active') {
      throw conflict('ALREADY_MEMBER', 'This person is already a member');
    }

    const token = createOneTimeToken();
    const invitation = await this.transactions.run(async () => {
      const created = await this.invitations.replacePending(scope, {
        email,
        roleIds: roles.map(({ id }) => id),
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        invitedBy: actor.userId,
      });
      await this.audit.recordTenant(
        scope,
        auditEntry(actor, 'invitation.created', 'invitation', created.id),
      );
      return created;
    });
    try {
      await this.mailer.send({ to: email, template: 'tenant-invitation', token });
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
