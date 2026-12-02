import { Injectable } from '@nestjs/common';
import { DomainError, forbidden, notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import {
  covers,
  locationScopeFor,
  narrowTo,
  type LocationScope,
} from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { TenantMembershipRepository } from '../../access-control/domain/repositories/membership.repository';
import { AuditLog } from '../../audit/domain/audit-log';
import { CustomFieldValuesService } from '../../custom-fields/application/custom-field-values.service';
import { EmployeeRepository, type Employee, type EmployeeDetails } from '../domain/employee';
import { LocationRepository } from '../domain/location';

/** `customFields` is checked against the company's definitions of the entity `employee`. */
export type EmployeeInput = EmployeeDetails & { customFields?: unknown };

const outside = () =>
  forbidden('LOCATION_FORBIDDEN', 'You cannot manage employees of this location');

/** Never reveals locations that the viewer may not see. */
const visible = (scope: LocationScope, employee: Employee): Employee => ({
  ...employee,
  locationIds: employee.locationIds.filter((id) => covers(scope, [id])),
});

@Injectable()
export class EmployeeService {
  constructor(
    private readonly employees: EmployeeRepository,
    private readonly locations: LocationRepository,
    private readonly memberships: TenantMembershipRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
    private readonly customFields: CustomFieldValuesService,
  ) {}

  async page(
    access: TenantAccess,
    query: PageQuery<'createdAt' | 'name'>,
    filter: { status?: Employee['status']; locationId?: string },
  ): Promise<Page<Employee>> {
    const scope = locationScopeFor(access, PERMISSION.employeesRead);
    const { status, locationId } = filter;
    const within = locationId ? narrowTo(scope, locationId) : scope;
    const page = await this.employees.page(within, query, status);
    return { ...page, items: page.items.map((employee) => visible(scope, employee)) };
  }

  async get(access: TenantAccess, id: string): Promise<Employee> {
    const scope = locationScopeFor(access, PERMISSION.employeesRead);
    const employee = await this.employees.findById(scope, id);
    if (!employee) throw notFound('Employee');
    return visible(scope, employee);
  }

  create(actor: TenantActor, { customFields, ...input }: EmployeeInput): Promise<Employee> {
    const scope = locationScopeFor(actor.tenant, PERMISSION.employeesManage);
    return this.transactions.run(async () => {
      const details = await this.checked(scope, input);
      const values = await this.customFields.prepare(scope.tenant, 'employee', customFields, null);
      const employee = await this.employees.create(scope, details, values);
      await this.record(actor, 'employee.created', employee.id);
      return employee;
    });
  }

  update(
    actor: TenantActor,
    id: string,
    { customFields, ...input }: EmployeeInput,
  ): Promise<Employee> {
    const scope = locationScopeFor(actor.tenant, PERMISSION.employeesManage);
    return this.transactions.run(async () => {
      const details = await this.checked(scope, input);
      const stored = await this.requireManageable(scope, id);
      const values = await this.customFields.prepare(
        scope.tenant,
        'employee',
        customFields,
        stored.customFields,
      );
      const employee = await this.employees.update(scope, id, details, values);
      if (!employee) throw notFound('Employee');
      await this.record(actor, 'employee.updated', id);
      return employee;
    });
  }

  /** The route needs members.manage company-wide, because it concerns a login. */
  link(actor: TenantActor, id: string, membershipId: string | null): Promise<Employee> {
    const scope = locationScopeFor(actor.tenant, PERMISSION.membersManage);
    return this.transactions.run(async () => {
      if (membershipId) {
        const member = await this.memberships.findById(scope.tenant, membershipId);
        if (member?.status !== 'active') throw notFound('Member');
      }
      const employee = await this.employees.link(scope, id, membershipId);
      if (!employee) throw notFound('Employee');
      await this.record(actor, membershipId ? 'employee.linked' : 'employee.unlinked', id);
      return employee;
    });
  }

  private async checked(scope: LocationScope, input: EmployeeDetails): Promise<EmployeeDetails> {
    const locationIds = [...new Set(input.locationIds)];
    if (!covers(scope, locationIds)) throw outside();
    const known = await this.locations.countExisting(scope.tenant, locationIds);
    if (locationIds.length === 0 || known !== locationIds.length) {
      throw new DomainError('validation', 'LOCATION_NOT_FOUND', 'A location does not exist');
    }
    return { ...input, locationIds };
  }

  private async requireManageable(scope: LocationScope, id: string): Promise<Employee> {
    const employee = await this.employees.findById(scope, id);
    if (!employee) throw notFound('Employee');
    if (!covers(scope, employee.locationIds)) throw outside();
    return employee;
  }

  private record(actor: TenantActor, action: string, id: string): Promise<void> {
    return this.audit.recordTenant(actor.tenant.scope, auditEntry(actor, action, 'employee', id));
  }
}
