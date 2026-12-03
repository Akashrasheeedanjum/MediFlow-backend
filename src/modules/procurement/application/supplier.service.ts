import { Injectable } from '@nestjs/common';
import { conflict, DomainError, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { AuditLog } from '../../audit/domain/audit-log';
import {
  PurchaseOrderRepository,
  SupplierRepository,
  type Supplier,
  type SupplierDetails,
  type SupplierFilter,
  type SupplierSort,
  type SupplierStatus,
} from '../domain/procurement';
import { cleanSupplier, normalizeSupplierCode } from '../domain/rules';

export interface SupplierInput extends SupplierDetails {
  readonly code: string;
  readonly status: SupplierStatus;
}

const versionConflict = () =>
  conflict('VERSION_CONFLICT', 'The supplier was changed meanwhile. Reload it and try again');

/**
 * Suppliers of a company, shared by all its locations like the catalog. Never visible to another
 * company: every query goes through the tenant-scoped repository.
 */
@Injectable()
export class SupplierService {
  constructor(
    private readonly suppliers: SupplierRepository,
    private readonly orders: PurchaseOrderRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    scope: TenantScope,
    query: PageQuery<SupplierSort>,
    filter: SupplierFilter,
  ): Promise<Page<Supplier>> {
    return this.suppliers.page(scope, query, filter);
  }

  async get(scope: TenantScope, id: string): Promise<Supplier> {
    const supplier = await this.suppliers.findById(scope, id);
    if (!supplier) throw notFound('Supplier');
    return supplier;
  }

  async create(actor: TenantActor, input: SupplierInput): Promise<Supplier> {
    const code = normalizeSupplierCode(input.code);
    const details = clean(input);
    if (!code) throw invalidSupplier([{ field: 'code', code: 'INVALID' }]);
    return this.transactions.run(async () => {
      const supplier = await this.suppliers.create(actor.tenant.scope, {
        ...details,
        code,
        status: input.status,
      });
      await this.record(actor, 'supplier.created', supplier);
      return supplier;
    });
  }

  async update(
    actor: TenantActor,
    id: string,
    expectedVersion: number,
    input: SupplierDetails,
  ): Promise<Supplier> {
    const details = clean(input);
    return this.transactions.run(async () => {
      const stored = await this.get(actor.tenant.scope, id);
      if (stored.version !== expectedVersion) throw versionConflict();
      const updated = await this.suppliers.update(actor.tenant.scope, id, expectedVersion, details);
      if (!updated) throw versionConflict();
      const changed = (Object.keys(details) as (keyof SupplierDetails)[]).filter(
        (key) => details[key] !== stored[key],
      );
      await this.record(actor, 'supplier.updated', updated, { changed });
      return updated;
    });
  }

  async setStatus(actor: TenantActor, id: string, status: SupplierStatus): Promise<Supplier> {
    return this.transactions.run(async () => {
      const stored = await this.get(actor.tenant.scope, id);
      if (stored.status === status) return stored;
      const updated = await this.suppliers.update(actor.tenant.scope, id, stored.version, {
        status,
      });
      if (!updated) throw versionConflict();
      await this.record(
        actor,
        `supplier.${status === 'active' ? 'activated' : 'deactivated'}`,
        updated,
      );
      return updated;
    });
  }

  /**
   * Only a supplier without purchase documents can be deleted; others are deactivated instead.
   * A purchase order that names the supplier writes it in its own transaction, so the two never
   * both commit.
   */
  async delete(actor: TenantActor, id: string): Promise<void> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const supplier = await this.get(scope, id);
      if (!(await this.suppliers.touch(scope, id))) throw notFound('Supplier');
      if ((await this.orders.countForSupplier(scope, id)) > 0) {
        throw conflict(
          'SUPPLIER_IN_USE',
          'This supplier has purchase documents. Deactivate it instead',
        );
      }
      await this.suppliers.delete(scope, id);
      await this.record(actor, 'supplier.deleted', supplier);
    });
  }

  /**
   * For documents, inside their transaction: the supplier exists and is active, and it is written
   * so that a concurrent deletion or deactivation conflicts with the document.
   */
  async activeForDocument(actor: TenantActor, id: string): Promise<Supplier> {
    const scope = actor.tenant.scope;
    if (!(await this.suppliers.touch(scope, id))) throw notFound('Supplier');
    const supplier = await this.get(scope, id);
    if (supplier.status !== 'active') {
      throw conflict('SUPPLIER_INACTIVE', 'This supplier is inactive');
    }
    return supplier;
  }

  private async record(
    actor: TenantActor,
    action: string,
    supplier: Supplier,
    extra: Record<string, string | readonly string[]> = {},
  ) {
    const entry = auditEntry(actor, action, 'supplier', supplier.id, {
      code: supplier.code,
      ...extra,
    });
    await this.audit.recordTenant(actor.tenant.scope, entry);
  }
}

const invalidSupplier = (fields: { field: string; code: string }[]) =>
  new DomainError('validation', 'SUPPLIER_INVALID', 'Some fields are invalid', fields);

function clean(input: SupplierDetails): SupplierDetails {
  const result = cleanSupplier(input);
  if (!result.ok) throw invalidSupplier(result.fields);
  return result.value;
}
