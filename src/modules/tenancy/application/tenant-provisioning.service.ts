import { Injectable, Logger } from '@nestjs/common';
import { conflict, forbidden, notFound } from '../../../core/contracts/domain-error';
import { Mailer } from '../../../core/contracts/mailer';
import { TenantStarterData } from '../../../core/contracts/tenant-starter-data';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { createOneTimeToken, hashToken } from '../../../core/security/one-time-token';
import { auditEntry, type Actor } from '../../../core/tenancy/actor';
import { issueTenantScope, type TenantScope } from '../../../core/tenancy/tenant-scope';
import {
  OWNER_ROLE_KEY,
  TENANT_ROLE_TEMPLATES,
} from '../../access-control/domain/constants/permission-catalog';
import {
  MembershipDirectory,
  TenantMembershipRepository,
} from '../../access-control/domain/repositories/membership.repository';
import { TenantRoleRepository } from '../../access-control/domain/repositories/role.repository';
import { AuditLog } from '../../audit/domain/audit-log';
import { normalizeEmail } from '../../identity/domain/entities/user';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import { PlatformSettingsService } from '../../platform/application/platform-settings.service';
import type { Tenant } from '../domain/entities/tenant';
import { InvitationRepository, TenantRepository } from '../domain/repositories/tenant.repository';

const ADMIN_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

export const platformUserSeparate = () =>
  forbidden('PLATFORM_USER_SEPARATE', 'A platform account cannot belong to a company');

@Injectable()
export class TenantProvisioningService {
  private readonly logger = new Logger(TenantProvisioningService.name);

  constructor(
    private readonly transactions: TransactionRunner,
    private readonly tenants: TenantRepository,
    private readonly roles: TenantRoleRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly directory: MembershipDirectory,
    private readonly invitations: InvitationRepository,
    private readonly users: UserRepository,
    private readonly settings: PlatformSettingsService,
    private readonly mailer: Mailer,
    private readonly audit: AuditLog,
    private readonly starterData: TenantStarterData,
  ) {}

  /** Self-registration. Tenant, roles, owner and audit entry are created together or not at all. */
  async create(input: { name: string; slug: string }, actor: Actor): Promise<Tenant> {
    if (actor.isPlatformUser) throw platformUserSeparate();
    const { requireApproval } = await this.settings.assertSelfRegistration();
    if (!actor.emailVerified) {
      throw forbidden('EMAIL_NOT_VERIFIED', 'Verify your email address first');
    }
    return this.transactions.run(async () => {
      const tenant = await this.tenants.create({
        ...input,
        status: requireApproval ? 'pending' : 'active',
        adminEmail: actor.email,
        ownerAssignedAt: new Date(),
      });
      const scope = issueTenantScope(tenant.id);
      const ownerRoleId = await this.createRoles(scope);
      const owner = { roleId: ownerRoleId, locationId: null };
      await this.memberships.activate(scope, actor.userId, [owner]);
      await this.audit.recordTenant(
        scope,
        auditEntry(actor, 'tenant.created', 'tenant', tenant.id),
      );
      return tenant;
    });
  }

  /** By the platform: an empty company and an invitation for its first admin. */
  async createForAdmin(
    input: { name: string; slug: string; adminEmail: string },
    actor: Actor,
  ): Promise<Tenant> {
    const adminEmail = normalizeEmail(input.adminEmail);
    await this.assertNotPlatformUser(adminEmail);
    const token = createOneTimeToken();
    const tenant = await this.transactions.run(async () => {
      const created = await this.tenants.create({
        name: input.name,
        slug: input.slug,
        status: 'active',
        adminEmail,
        ownerAssignedAt: null,
      });
      const scope = issueTenantScope(created.id);
      const ownerRoleId = await this.createRoles(scope);
      await this.invite(scope, adminEmail, ownerRoleId, token, actor);
      await this.record(actor, 'platform.tenant.created', created.id);
      return created;
    });
    await this.deliver(adminEmail, token);
    return tenant;
  }

  /**
   * Only until an owner has joined. Later the platform must not be able to add anyone, because it
   * could add itself and read the company's data.
   */
  async reinviteAdmin(tenantId: string, email: string, actor: Actor): Promise<Tenant> {
    const adminEmail = normalizeEmail(email);
    await this.assertNotPlatformUser(adminEmail);
    const token = createOneTimeToken();
    const tenant = await this.transactions.run(async () => {
      if (!(await this.tenants.findById(tenantId))) throw notFound('Tenant');
      // Writes the company record, so that it conflicts with an owner joining right now.
      const updated = await this.tenants.setAdminEmailIfUnowned(tenantId, adminEmail);
      if (!updated) {
        throw conflict('ADMIN_ALREADY_JOINED', 'The company already has an administrator');
      }
      const scope = issueTenantScope(tenantId);
      const ownerRole = await this.roles.findByKey(scope, OWNER_ROLE_KEY);
      if (!ownerRole) throw new Error('The company has no owner role');
      await this.invitations.revokeAllPending(scope);
      await this.invite(scope, adminEmail, ownerRole.id, token, actor);
      await this.record(actor, 'platform.tenant.admin-invited', tenantId);
      return updated;
    });
    await this.deliver(adminEmail, token);
    return tenant;
  }

  async listFor(userId: string): Promise<Tenant[]> {
    const memberships = await this.directory.listActive(userId);
    const tenants = await this.tenants.findByIds(memberships.map(({ tenantId }) => tenantId));
    return tenants.filter(({ status }) => status !== 'suspended');
  }

  private async assertNotPlatformUser(email: string): Promise<void> {
    const user = await this.users.findByEmail(email);
    if (user && user.platformRoleIds.length > 0) throw platformUserSeparate();
  }

  /** Roles and the reference data that every company starts with. */
  private async createRoles(scope: TenantScope): Promise<string> {
    await this.starterData.create(scope);
    let ownerRoleId = '';
    for (const { key, name, permissions } of TENANT_ROLE_TEMPLATES) {
      const role = await this.roles.create(scope, { key, name, permissions });
      if (key === OWNER_ROLE_KEY) ownerRoleId = role.id;
    }
    return ownerRoleId;
  }

  private async invite(
    scope: TenantScope,
    email: string,
    ownerRoleId: string,
    token: string,
    actor: Actor,
  ): Promise<void> {
    const invitation = await this.invitations.replacePending(scope, {
      email,
      assignments: [{ roleId: ownerRoleId, locationId: null }],
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + ADMIN_INVITATION_TTL_MS),
      invitedBy: actor.userId,
    });
    await this.audit.recordTenant(
      scope,
      auditEntry(actor, 'invitation.created', 'invitation', invitation.id, { byPlatform: true }),
    );
  }

  private record(actor: Actor, action: string, tenantId: string): Promise<void> {
    return this.audit.recordPlatform(auditEntry(actor, action, 'tenant', tenantId));
  }

  private async deliver(email: string, token: string): Promise<void> {
    // For the reader only; the stored expiry was set moments earlier from the same TTL.
    const expiresAt = new Date(Date.now() + ADMIN_INVITATION_TTL_MS);
    try {
      await this.mailer.send({ to: email, template: 'tenant-invitation', token, expiresAt });
    } catch {
      this.logger.error('Sending "tenant-invitation" failed');
    }
  }
}
