import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { CustomFieldValues } from '../../custom-fields/domain/values';

export type LocationType = 'branch' | 'warehouse';
export type LocationStatus = 'active' | 'inactive';

export interface OpeningHours {
  /** 0 is Sunday. */
  readonly day: number;
  readonly opens: string;
  readonly closes: string;
}

export interface LocationDetails {
  readonly name: string;
  readonly phone: string;
  readonly email: string;
  readonly address: string;
  readonly city: string;
  readonly openingHours: readonly OpeningHours[];
}

export interface Location extends LocationDetails {
  readonly id: string;
  readonly type: LocationType;
  readonly code: string;
  readonly status: LocationStatus;
  /** Values by field key, including those of inactive fields. */
  readonly customFields: CustomFieldValues;
  readonly createdAt: Date;
}

export interface LocationFilter {
  type?: LocationType;
  status?: LocationStatus;
}

export abstract class LocationRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'createdAt' | 'name'>,
    filter: LocationFilter,
  ): Promise<Page<Location>>;
  abstract findById(scope: LocationScope, id: string): Promise<Location | null>;
  /** Throws a conflict when the code is taken in this company. */
  abstract create(
    scope: TenantScope,
    input: LocationDetails & Pick<Location, 'type' | 'code'>,
    customFields: CustomFieldValues,
  ): Promise<Location>;
  /** Replaces all custom field values with the prepared ones. */
  abstract update(
    scope: LocationScope,
    id: string,
    details: LocationDetails,
    customFields: CustomFieldValues,
  ): Promise<Location | null>;
  abstract setStatus(
    scope: LocationScope,
    id: string,
    status: LocationStatus,
  ): Promise<Location | null>;
  /** Ids only, for checking assignments and building access. */
  abstract findActiveIds(scope: TenantScope): Promise<string[]>;
  abstract countExisting(scope: TenantScope, ids: readonly string[]): Promise<number>;
}
