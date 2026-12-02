import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { conflict } from '../../../core/contracts/domain-error';
import type { PageQuery } from '../../../core/contracts/pagination';
import {
  assertLocationScope,
  covers,
  type LocationScope,
} from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { isDuplicateKey, oid } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import type { CustomFieldValues } from '../../custom-fields/domain/values';
import { fromStoredValues, toStoredValues } from '../../custom-fields/infrastructure/stored-values';
import type { Employee, EmployeeDetails, EmployeeRepository } from '../domain/employee';
import { EMPLOYEE_MODEL, type EmployeeRecord } from './organization.schemas';

const toEmployee = (row: Stored<EmployeeRecord>): Employee => ({
  id: row._id.toHexString(),
  number: row.number,
  name: row.name,
  jobTitle: row.jobTitle,
  phone: row.phone,
  email: row.email,
  locationIds: row.locationIds.map((id) => id.toHexString()),
  status: row.status,
  membershipId: row.membershipId?.toHexString() ?? null,
  customFields: fromStoredValues(row.customFields),
  createdAt: row.createdAt,
});
const orNull = (row: Stored<EmployeeRecord> | null) => (row ? toEmployee(row) : null);

function within(scope: LocationScope, where: Record<string, unknown>) {
  assertLocationScope(scope);
  if (scope.locationIds === 'all') return where;
  return { ...where, locationIds: { $in: scope.locationIds.map(oid) } };
}

/** For changes: all locations of the employee must be permitted, not just one. */
function entirelyWithin(scope: LocationScope, where: Record<string, unknown>) {
  assertLocationScope(scope);
  if (scope.locationIds === 'all') return where;
  const ids = scope.locationIds.map(oid);
  return { ...where, locationIds: { $not: { $elemMatch: { $nin: ids } } } };
}

const valuesOf = (details: EmployeeDetails) => ({
  number: details.number,
  name: details.name,
  jobTitle: details.jobTitle,
  phone: details.phone,
  email: details.email,
  status: details.status,
  locationIds: details.locationIds.map(oid),
});

function assertCovers(scope: LocationScope, locationIds: readonly string[]): void {
  assertLocationScope(scope);
  if (locationIds.length === 0 || !covers(scope, locationIds)) {
    throw new Error('An employee was written outside of the location scope');
  }
}

async function unique<T>(work: Promise<T>, code: string, message: string): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict(code, message);
    throw error;
  }
}
const uniqueNumber = <T>(work: Promise<T>) =>
  unique(work, 'EMPLOYEE_NUMBER_TAKEN', 'This employee number is in use');

@Injectable()
export class MongoEmployeeRepository
  extends TenantScopedRepository<EmployeeRecord>
  implements EmployeeRepository
{
  constructor(@InjectModel(EMPLOYEE_MODEL) employees: Model<EmployeeRecord>) {
    super(employees);
  }

  async page(
    scope: LocationScope,
    query: PageQuery<'createdAt' | 'name'>,
    status?: Employee['status'],
  ) {
    const page = await this.pageIn(scope.tenant, within(scope, status ? { status } : {}), query);
    return { ...page, items: page.items.map(toEmployee) };
  }

  async findById(scope: LocationScope, id: string) {
    return orNull(await this.findOneIn(scope.tenant, within(scope, { _id: oid(id) })));
  }

  async create(scope: LocationScope, details: EmployeeDetails, customFields: CustomFieldValues) {
    assertCovers(scope, details.locationIds);
    const values = { ...valuesOf(details), customFields: toStoredValues(customFields) };
    return toEmployee(await uniqueNumber(this.insertIn(scope.tenant, values)));
  }

  async update(
    scope: LocationScope,
    id: string,
    details: EmployeeDetails,
    customFields: CustomFieldValues,
  ) {
    assertCovers(scope, details.locationIds);
    const where = entirelyWithin(scope, { _id: oid(id) });
    const values = { ...valuesOf(details), customFields: toStoredValues(customFields) };
    return orNull(await uniqueNumber(this.updateOneIn(scope.tenant, where, values)));
  }

  async link(scope: LocationScope, id: string, membershipId: string | null) {
    const where = entirelyWithin(scope, { _id: oid(id) });
    const work = membershipId
      ? this.updateOneIn(scope.tenant, where, { membershipId: oid(membershipId) })
      : this.unsetIn(scope.tenant, where, 'membershipId');
    return orNull(
      await unique(work, 'LOGIN_ALREADY_LINKED', 'This login belongs to another employee'),
    );
  }

  async unlinkMember(scope: TenantScope, membershipId: string) {
    await this.unsetIn(scope, { membershipId: oid(membershipId) }, 'membershipId');
  }
}
