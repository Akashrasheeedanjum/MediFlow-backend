import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../../core/contracts/domain-error';
import { TenantStarterData } from '../../../core/contracts/tenant-starter-data';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { AuditLog } from '../../audit/domain/audit-log';
import { inUse, type ActiveStatus } from '../domain/common';
import { ProductRepository } from '../domain/product';
import { UNIT_LIMIT, UnitRepository, type Unit } from '../domain/unit';

@Injectable()
export class UnitService {
  constructor(
    private readonly units: UnitRepository,
    private readonly products: ProductRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  list(scope: TenantScope, status?: ActiveStatus): Promise<Unit[]> {
    return this.units.list(scope, status);
  }

  async get(scope: TenantScope, id: string): Promise<Unit> {
    const unit = await this.units.findById(scope, id);
    if (!unit) throw notFound('Unit');
    return unit;
  }

  create(actor: TenantActor, input: { code: string; name: string }): Promise<Unit> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      if ((await this.units.count(scope)) >= UNIT_LIMIT) {
        throw conflict('UNIT_LIMIT', `A company can have at most ${UNIT_LIMIT} units`);
      }
      const unit = await this.units.create(scope, input);
      return this.record(actor, 'unit.created', unit);
    });
  }

  /** Only the name changes. The code is fixed, and quantities refer to the unit by id. */
  rename(actor: TenantActor, id: string, name: string): Promise<Unit> {
    return this.transactions.run(async () => {
      const unit = await this.units.rename(actor.tenant.scope, id, name);
      if (!unit) throw notFound('Unit');
      return this.record(actor, 'unit.updated', unit);
    });
  }

  /**
   * A unit used by an active product cannot be deactivated. The status write conflicts with an
   * activation that writes the unit at the same time, so the check cannot be passed by a race.
   */
  setStatus(actor: TenantActor, id: string, status: ActiveStatus): Promise<Unit> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      if (status === 'inactive' && (await this.products.countActive(scope, { unitId: id })) > 0) {
        throw inUse('UNIT_IN_USE', 'Active products use this unit');
      }
      const unit = await this.units.setStatus(scope, id, status);
      if (!unit) throw notFound('Unit');
      return this.record(actor, `unit.${status}`, unit);
    });
  }

  private async record(actor: TenantActor, action: string, unit: Unit): Promise<Unit> {
    const entry = auditEntry(actor, action, 'unit', unit.id, { code: unit.code });
    await this.audit.recordTenant(actor.tenant.scope, entry);
    return unit;
  }
}

/** Every new company starts with the common pharmacy units. */
@Injectable()
export class StarterUnits extends TenantStarterData {
  constructor(private readonly units: UnitRepository) {
    super();
  }

  create(scope: TenantScope): Promise<void> {
    return this.units.createStarter(scope);
  }
}
