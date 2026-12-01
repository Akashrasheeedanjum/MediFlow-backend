import { Injectable } from '@nestjs/common';
import { notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import {
  LocationRepository,
  type Location,
  type LocationDetails,
  type LocationFilter,
  type LocationStatus,
} from '../domain/location';

@Injectable()
export class LocationService {
  constructor(
    private readonly locations: LocationRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    access: TenantAccess,
    query: PageQuery<'createdAt' | 'name'>,
    filter: LocationFilter,
  ): Promise<Page<Location>> {
    return this.locations.page(locationScopeFor(access, PERMISSION.locationsRead), query, filter);
  }

  async get(access: TenantAccess, id: string): Promise<Location> {
    const scope = locationScopeFor(access, PERMISSION.locationsRead);
    const location = await this.locations.findById(scope, id);
    if (!location) throw notFound('Location');
    return location;
  }

  create(
    actor: TenantActor,
    input: LocationDetails & Pick<Location, 'type' | 'code'>,
  ): Promise<Location> {
    return this.transactions.run(async () => {
      const location = await this.locations.create(actor.tenant.scope, input);
      await this.record(actor, 'location.created', location);
      return location;
    });
  }

  update(actor: TenantActor, id: string, details: LocationDetails): Promise<Location> {
    return this.transactions.run(async () => {
      const scope = locationScopeFor(actor.tenant, PERMISSION.locationsManage);
      const location = await this.locations.update(scope, id, details);
      if (!location) throw notFound('Location');
      await this.record(actor, 'location.updated', location);
      return location;
    });
  }

  setStatus(actor: TenantActor, id: string, status: LocationStatus): Promise<Location> {
    return this.transactions.run(async () => {
      const scope = locationScopeFor(actor.tenant, PERMISSION.locationsManage);
      const location = await this.locations.setStatus(scope, id, status);
      if (!location) throw notFound('Location');
      await this.record(actor, `location.${status}`, location);
      return location;
    });
  }

  private record(actor: TenantActor, action: string, { id, type }: Location): Promise<void> {
    const entry = auditEntry(actor, action, 'location', id, { type });
    return this.audit.recordTenant(actor.tenant.scope, entry);
  }
}
