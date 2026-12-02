import { Injectable } from '@nestjs/common';
import { notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { LocationActivity } from '../../../core/contracts/location-activity';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { locationScopeFor } from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { AuditLog } from '../../audit/domain/audit-log';
import { CustomFieldValuesService } from '../../custom-fields/application/custom-field-values.service';
import {
  LocationRepository,
  type Location,
  type LocationDetails,
  type LocationFilter,
  type LocationStatus,
} from '../domain/location';

/** `customFields` is checked against the company's definitions of the entity `location`. */
export type LocationInput = LocationDetails & { customFields?: unknown };

@Injectable()
export class LocationService {
  constructor(
    private readonly locations: LocationRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
    private readonly customFields: CustomFieldValuesService,
    private readonly activity: LocationActivity,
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
    { customFields, ...input }: LocationInput & Pick<Location, 'type' | 'code'>,
  ): Promise<Location> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const values = await this.customFields.prepare(scope, 'location', customFields, null);
      const location = await this.locations.create(scope, input, values);
      await this.record(actor, 'location.created', location);
      return location;
    });
  }

  update(actor: TenantActor, id: string, { customFields, ...details }: LocationInput) {
    return this.transactions.run(async (): Promise<Location> => {
      const scope = locationScopeFor(actor.tenant, PERMISSION.locationsManage);
      const stored = await this.locations.findById(scope, id);
      if (!stored) throw notFound('Location');
      const values = await this.customFields.prepare(
        scope.tenant,
        'location',
        customFields,
        stored.customFields,
      );
      const location = await this.locations.update(scope, id, details, values);
      if (!location) throw notFound('Location');
      await this.record(actor, 'location.updated', location);
      return location;
    });
  }

  setStatus(actor: TenantActor, id: string, status: LocationStatus): Promise<Location> {
    return this.transactions.run(async () => {
      const scope = locationScopeFor(actor.tenant, PERMISSION.locationsManage);
      if (status === 'inactive') {
        const stored = await this.locations.findById(scope, id);
        if (!stored) throw notFound('Location');
        // Rule R3: refused while it holds stock; conflicts with stock operations running now.
        await this.activity.assertCanDeactivate(scope.tenant, id);
      }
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
