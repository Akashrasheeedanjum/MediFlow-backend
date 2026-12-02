import { Injectable } from '@nestjs/common';
import { notFound } from '../../../core/contracts/domain-error';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { AuditLog } from '../../audit/domain/audit-log';
import { BrandRepository, type Brand, type BrandFilter } from '../domain/brand';
import { inUse, type ActiveStatus } from '../domain/common';
import { ProductRepository } from '../domain/product';

@Injectable()
export class BrandService {
  constructor(
    private readonly brands: BrandRepository,
    private readonly products: ProductRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  page(
    scope: TenantScope,
    query: PageQuery<'name' | 'createdAt'>,
    filter: BrandFilter,
  ): Promise<Page<Brand>> {
    return this.brands.page(scope, query, filter);
  }

  async get(scope: TenantScope, id: string): Promise<Brand> {
    const brand = await this.brands.findById(scope, id);
    if (!brand) throw notFound('Brand');
    return brand;
  }

  create(actor: TenantActor, name: string): Promise<Brand> {
    return this.transactions.run(async () => {
      const brand = await this.brands.create(actor.tenant.scope, name);
      return this.record(actor, 'brand.created', brand);
    });
  }

  /** Products refer to the brand by id, so a new name shows everywhere. */
  rename(actor: TenantActor, id: string, name: string): Promise<Brand> {
    return this.transactions.run(async () => {
      const brand = await this.brands.rename(actor.tenant.scope, id, name);
      if (!brand) throw notFound('Brand');
      return this.record(actor, 'brand.updated', brand);
    });
  }

  /** A brand of active products stays active. See UnitService.setStatus for the race. */
  setStatus(actor: TenantActor, id: string, status: ActiveStatus): Promise<Brand> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      if (status === 'inactive' && (await this.products.countActive(scope, { brandId: id })) > 0) {
        throw inUse('BRAND_IN_USE', 'Active products have this brand');
      }
      const brand = await this.brands.setStatus(scope, id, status);
      if (!brand) throw notFound('Brand');
      return this.record(actor, `brand.${status}`, brand);
    });
  }

  private async record(actor: TenantActor, action: string, brand: Brand): Promise<Brand> {
    await this.audit.recordTenant(actor.tenant.scope, auditEntry(actor, action, 'brand', brand.id));
    return brand;
  }
}
