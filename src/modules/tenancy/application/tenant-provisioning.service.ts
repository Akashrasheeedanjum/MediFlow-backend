import { Injectable } from '@nestjs/common';
import { forbidden } from '../../../core/contracts/domain-error';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { issueTenantScope } from '../../../core/tenancy/tenant-scope';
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
import type { Tenant } from '../domain/entities/tenant';
import { TenantRepository } from '../domain/repositories/tenant.repository';
import { auditEntry, type Actor } from './actor';

@Injectable()
export class TenantProvisioningService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly tenants: TenantRepository,
    private readonly roles: TenantRoleRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly directory: MembershipDirectory,
    private readonly audit: AuditLog,
  ) {}

  /** Tenant, roles, owner membership and audit entry are created together or not at all. */
  create(input: { name: string; slug: string }, actor: Actor): Promise<Tenant> {
    if (!actor.emailVerified) {
      throw forbidden('EMAIL_NOT_VERIFIED', 'Verify your email address first');
    }
    return this.transactions.run(async () => {
      const tenant = await this.tenants.create(input);
      const scope = issueTenantScope(tenant.id);
      for (const { key, name, permissions } of TENANT_ROLE_TEMPLATES) {
        const role = await this.roles.create(scope, { key, name, permissions });
        if (key === OWNER_ROLE_KEY) await this.memberships.activate(scope, actor.userId, [role.id]);
      }
      await this.audit.recordTenant(
        scope,
        auditEntry(actor, 'tenant.created', 'tenant', tenant.id),
      );
      return tenant;
    });
  }

  async listFor(userId: string): Promise<Tenant[]> {
    const memberships = await this.directory.listActive(userId);
    const tenants = await this.tenants.findByIds(memberships.map(({ tenantId }) => tenantId));
    return tenants.filter(({ status }) => status === 'active');
  }
}
