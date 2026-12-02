import type { TenantScope } from '../tenancy/tenant-scope';

/**
 * Reference data that every new company starts with, such as units of measurement. It runs inside
 * the transaction that creates the company, so a company never exists without it. The tenancy
 * module knows only this contract; the module that owns the data implements it.
 */
export abstract class TenantStarterData {
  abstract create(scope: TenantScope): Promise<void>;
}
