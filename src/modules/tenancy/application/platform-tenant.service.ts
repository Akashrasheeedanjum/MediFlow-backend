import { Injectable } from '@nestjs/common';
import { notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { AuditLog } from '../../audit/domain/audit-log';
import type { Tenant } from '../domain/entities/tenant';
import { TenantRepository } from '../domain/repositories/tenant.repository';
import { auditEntry, type Actor } from '../../../core/tenancy/actor';

/** Works on the tenant registry only. It never obtains a scope, so it cannot read tenant data. */
@Injectable()
export class PlatformTenantService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly tenants: TenantRepository,
    private readonly audit: AuditLog,
  ) {}

  page(query: PageQuery<'createdAt' | 'name'>, status?: Tenant['status']): Promise<Page<Tenant>> {
    return this.tenants.page(query, status);
  }

  setStatus(actor: Actor, id: string, status: Tenant['status']): Promise<Tenant> {
    return this.transactions.run(async () => {
      const tenant = await this.tenants.setStatus(id, status);
      if (!tenant) throw notFound('Tenant');
      await this.audit.recordPlatform(auditEntry(actor, `platform.tenant.${status}`, 'tenant', id));
      return tenant;
    });
  }
}
