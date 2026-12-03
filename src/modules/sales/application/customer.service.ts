import { Injectable } from '@nestjs/common';
import { conflict, DomainError, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { AuditLog } from '../../audit/domain/audit-log';
import {
  CUSTOMER_CODE,
  CUSTOMER_TEXT,
  CustomerRepository,
  type Customer,
  type CustomerDetails,
  type CustomerFilter,
  type CustomerSort,
  type CustomerStatus,
} from '../domain/sales';

export interface CustomerInput extends CustomerDetails {
  readonly code: string;
  readonly status: CustomerStatus;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const invalidCustomer = (fields: { field: string; code: string }[]) =>
  new DomainError('validation', 'CUSTOMER_INVALID', 'Some fields are invalid', fields);
const versionConflict = () =>
  conflict('VERSION_CONFLICT', 'The customer was changed meanwhile. Reload it and try again');

export function normalizeCustomerCode(code: string): string | null {
  const value = code.trim().toUpperCase();
  return CUSTOMER_CODE.test(value) ? value : null;
}

/** Trimmed details, or the fields that are wrong. */
export function cleanCustomer(input: CustomerDetails): CustomerDetails {
  const trim = (text: string) => text.trim().replace(/\s+/g, ' ');
  const value: CustomerDetails = {
    name: trim(input.name),
    phone: trim(input.phone),
    email: input.email.trim().toLowerCase(),
    address: input.address.trim(),
    city: trim(input.city),
    taxNumber: trim(input.taxNumber),
    notes: input.notes.trim(),
  };
  const fields: { field: string; code: string }[] = [];
  if (!value.name) fields.push({ field: 'name', code: 'REQUIRED' });
  for (const [field, max] of Object.entries(CUSTOMER_TEXT)) {
    if (value[field as keyof CustomerDetails].length > max) {
      fields.push({ field, code: 'TOO_LONG' });
    }
  }
  if (value.email && !EMAIL.test(value.email)) fields.push({ field: 'email', code: 'INVALID' });
  if (fields.length > 0) throw invalidCustomer(fields);
  return value;
}

/**
 * Customers of a company, shared by all its locations like suppliers. Never visible to another
 * company: every query goes through the tenant-scoped repository.
 */
@Injectable()
export class CustomerService {
  constructor(
    private readonly customers: CustomerRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    scope: TenantScope,
    query: PageQuery<CustomerSort>,
    filter: CustomerFilter,
  ): Promise<Page<Customer>> {
    return this.customers.page(scope, query, filter);
  }

  async get(scope: TenantScope, id: string): Promise<Customer> {
    const customer = await this.customers.findById(scope, id);
    if (!customer) throw notFound('Customer');
    return customer;
  }

  async create(actor: TenantActor, input: CustomerInput): Promise<Customer> {
    const code = normalizeCustomerCode(input.code);
    const details = cleanCustomer(input);
    if (!code) throw invalidCustomer([{ field: 'code', code: 'INVALID' }]);
    return this.transactions.run(async () => {
      const customer = await this.customers.create(actor.tenant.scope, {
        ...details,
        code,
        status: input.status,
      });
      await this.record(actor, 'customer.created', customer);
      return customer;
    });
  }

  async update(
    actor: TenantActor,
    id: string,
    expectedVersion: number,
    input: CustomerDetails,
  ): Promise<Customer> {
    const details = cleanCustomer(input);
    return this.transactions.run(async () => {
      const stored = await this.get(actor.tenant.scope, id);
      if (stored.version !== expectedVersion) throw versionConflict();
      const updated = await this.customers.update(actor.tenant.scope, id, expectedVersion, details);
      if (!updated) throw versionConflict();
      const changed = (Object.keys(details) as (keyof CustomerDetails)[]).filter(
        (key) => details[key] !== stored[key],
      );
      await this.record(actor, 'customer.updated', updated, { changed });
      return updated;
    });
  }

  /** Customers are never deleted: their sales keep a copy of them. */
  async setStatus(actor: TenantActor, id: string, status: CustomerStatus): Promise<Customer> {
    return this.transactions.run(async () => {
      const stored = await this.get(actor.tenant.scope, id);
      if (stored.status === status) return stored;
      const updated = await this.customers.update(actor.tenant.scope, id, stored.version, {
        status,
      });
      if (!updated) throw versionConflict();
      await this.record(
        actor,
        `customer.${status === 'active' ? 'activated' : 'deactivated'}`,
        updated,
      );
      return updated;
    });
  }

  /**
   * For a sale, inside its transaction: the customer exists and is active, and it is written so
   * that a concurrent deactivation conflicts with the sale.
   */
  async activeForSale(actor: TenantActor, id: string): Promise<Customer> {
    const scope = actor.tenant.scope;
    if (!(await this.customers.touch(scope, id))) throw notFound('Customer');
    const customer = await this.get(scope, id);
    if (customer.status !== 'active') {
      throw conflict('CUSTOMER_INACTIVE', 'This customer is inactive');
    }
    return customer;
  }

  private async record(
    actor: TenantActor,
    action: string,
    customer: Customer,
    extra: Record<string, string | readonly string[]> = {},
  ) {
    const entry = auditEntry(actor, action, 'customer', customer.id, {
      code: customer.code,
      ...extra,
    });
    await this.audit.recordTenant(actor.tenant.scope, entry);
  }
}
