import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../../core/contracts/domain-error';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { AuditLog } from '../../audit/domain/audit-log';
import {
  TaxClassRepository,
  type TaxClass,
  type TaxClassDetails,
  type TaxClassStatus,
} from '../domain/tax';

@Injectable()
export class TaxClassService {
  constructor(
    private readonly classes: TaxClassRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  list(scope: TenantScope): Promise<TaxClass[]> {
    return this.classes.list(scope);
  }

  create(actor: TenantActor, input: TaxClassDetails & { code: string }): Promise<TaxClass> {
    return this.transactions.run(async () => {
      const created = await this.classes.create(actor.tenant.scope, input);
      return this.record(actor, 'tax-class.created', created);
    });
  }

  /** Documents keep the rate they were made with, so a new rate applies to new documents only. */
  update(actor: TenantActor, id: string, details: TaxClassDetails): Promise<TaxClass> {
    return this.transactions.run(async () => {
      const updated = await this.classes.update(actor.tenant.scope, id, details);
      if (!updated) throw notFound('Tax class');
      return this.record(actor, 'tax-class.updated', updated);
    });
  }

  setStatus(actor: TenantActor, id: string, status: TaxClassStatus): Promise<TaxClass> {
    return this.transactions.run(async () => {
      const updated = await this.classes.setStatus(actor.tenant.scope, id, status);
      if (!updated) throw notFound('Tax class');
      return this.record(actor, `tax-class.${status}`, updated);
    });
  }

  makeDefault(actor: TenantActor, id: string): Promise<TaxClass> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const updated = await this.classes.makeDefault(scope, id);
      if (!updated) {
        if (await this.classes.findById(scope, id)) {
          throw conflict('TAX_CLASS_INACTIVE', 'Only an active tax class can be the default');
        }
        throw notFound('Tax class');
      }
      return this.record(actor, 'tax-class.default', updated);
    });
  }

  private async record(actor: TenantActor, action: string, taxClass: TaxClass): Promise<TaxClass> {
    const { id, code, rate } = taxClass;
    const entry = auditEntry(actor, action, 'tax-class', id, { code, rate });
    await this.audit.recordTenant(actor.tenant.scope, entry);
    return taxClass;
  }
}
