import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { ActiveStatus } from './common';

export interface Brand {
  readonly id: string;
  /** Unique per company, ignoring case and extra spaces. */
  readonly name: string;
  readonly status: ActiveStatus;
  readonly createdAt: Date;
}

export const BRAND_NAME_MAX = 100;

export interface BrandFilter {
  status?: ActiveStatus;
  /** Part of the name. */
  q?: string;
}

export abstract class BrandRepository {
  abstract page(
    scope: TenantScope,
    query: PageQuery<'name' | 'createdAt'>,
    filter: BrandFilter,
  ): Promise<Page<Brand>>;
  abstract findById(scope: TenantScope, id: string): Promise<Brand | null>;
  /** Throws BRAND_NAME_TAKEN. */
  abstract create(scope: TenantScope, name: string): Promise<Brand>;
  /** Throws BRAND_NAME_TAKEN. */
  abstract rename(scope: TenantScope, id: string, name: string): Promise<Brand | null>;
  abstract setStatus(scope: TenantScope, id: string, status: ActiveStatus): Promise<Brand | null>;
  /** See UnitRepository.touchActive. */
  abstract touchActive(scope: TenantScope, ids: readonly string[]): Promise<number>;
}
