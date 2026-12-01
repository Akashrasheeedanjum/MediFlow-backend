import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { conflict } from '../../../core/contracts/domain-error';
import type { PageQuery } from '../../../core/contracts/pagination';
import { assertLocationScope, type LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { isDuplicateKey, oid } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import type {
  Location,
  LocationDetails,
  LocationFilter,
  LocationRepository,
  LocationStatus,
} from '../domain/location';
import { LOCATION_MODEL, type LocationRecord } from './organization.schemas';

const toLocation = (row: Stored<LocationRecord>): Location => ({
  id: row._id.toHexString(),
  type: row.type,
  code: row.code,
  name: row.name,
  phone: row.phone,
  email: row.email,
  address: row.address,
  city: row.city,
  openingHours: row.openingHours.map(({ day, opens, closes }) => ({ day, opens, closes })),
  status: row.status,
  createdAt: row.createdAt,
});
const orNull = (row: Stored<LocationRecord> | null) => (row ? toLocation(row) : null);

function within(scope: LocationScope, where: Record<string, unknown>) {
  assertLocationScope(scope);
  if (scope.locationIds === 'all') return where;
  // $and keeps both conditions when `where` selects an _id of its own.
  return { $and: [where, { _id: { $in: scope.locationIds.map(oid) } }] };
}

const detailsOf = ({ name, phone, email, address, city, openingHours }: LocationDetails) => ({
  name,
  phone,
  email,
  address,
  city,
  openingHours: [...openingHours],
});

@Injectable()
export class MongoLocationRepository
  extends TenantScopedRepository<LocationRecord>
  implements LocationRepository
{
  constructor(@InjectModel(LOCATION_MODEL) locations: Model<LocationRecord>) {
    super(locations);
  }

  async page(
    scope: LocationScope,
    query: PageQuery<'createdAt' | 'name'>,
    { type, status }: LocationFilter,
  ) {
    const where = within(scope, { ...(type && { type }), ...(status && { status }) });
    const page = await this.pageIn(scope.tenant, where, query);
    return { ...page, items: page.items.map(toLocation) };
  }

  async findById(scope: LocationScope, id: string) {
    return orNull(await this.findOneIn(scope.tenant, within(scope, { _id: oid(id) })));
  }

  async create(scope: TenantScope, input: LocationDetails & Pick<Location, 'type' | 'code'>) {
    try {
      const { type, code } = input;
      return toLocation(await this.insertIn(scope, { type, code, ...detailsOf(input) }));
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('LOCATION_CODE_TAKEN', 'This code is in use');
      throw error;
    }
  }

  async update(scope: LocationScope, id: string, details: LocationDetails) {
    const where = within(scope, { _id: oid(id) });
    return orNull(await this.updateOneIn(scope.tenant, where, detailsOf(details)));
  }

  async setStatus(scope: LocationScope, id: string, status: LocationStatus) {
    const where = within(scope, { _id: oid(id) });
    return orNull(await this.updateOneIn(scope.tenant, where, { status }));
  }

  async findActiveIds(scope: TenantScope) {
    return (await this.findIn(scope, { status: 'active' })).map((row) => row._id.toHexString());
  }

  countExisting(scope: TenantScope, ids: readonly string[]) {
    return this.countIn(scope, { _id: { $in: ids.map(oid) } });
  }
}
