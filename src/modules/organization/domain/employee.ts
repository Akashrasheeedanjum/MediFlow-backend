import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { CustomFieldValues } from '../../custom-fields/domain/values';

export interface EmployeeDetails {
  readonly number: string;
  readonly name: string;
  readonly jobTitle: string;
  readonly phone: string;
  readonly email: string;
  readonly locationIds: readonly string[];
  readonly status: 'active' | 'inactive';
}

export interface Employee extends EmployeeDetails {
  readonly id: string;
  /** The login of this person, if there is one. */
  readonly membershipId: string | null;
  /** Values by field key, including those of inactive fields. */
  readonly customFields: CustomFieldValues;
  readonly createdAt: Date;
}

/** Every operation sees only employees that work at a location of the scope. */
export abstract class EmployeeRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'createdAt' | 'name'>,
    status?: Employee['status'],
  ): Promise<Page<Employee>>;
  abstract findById(scope: LocationScope, id: string): Promise<Employee | null>;
  /** Throws a conflict when the number is taken in this company. */
  abstract create(
    scope: LocationScope,
    details: EmployeeDetails,
    customFields: CustomFieldValues,
  ): Promise<Employee>;
  /** Replaces all custom field values with the prepared ones. */
  abstract update(
    scope: LocationScope,
    id: string,
    details: EmployeeDetails,
    customFields: CustomFieldValues,
  ): Promise<Employee | null>;
  /** Throws a conflict when the login already belongs to another employee. */
  abstract link(
    scope: LocationScope,
    id: string,
    membershipId: string | null,
  ): Promise<Employee | null>;
  abstract unlinkMember(scope: TenantScope, membershipId: string): Promise<void>;
}
