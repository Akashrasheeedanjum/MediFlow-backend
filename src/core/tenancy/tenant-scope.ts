const issued = new WeakSet<object>();

/**
 * Proof that a tenant id came from a verified source. Tenant-owned repositories accept only
 * instances made by `issueTenantScope`, so a raw id from a request cannot reach them.
 */
export interface TenantScope {
  readonly tenantId: string;
}

/** ESLint allows this import only where membership or provisioning has been verified. */
export function issueTenantScope(tenantId: string): TenantScope {
  if (!/^[a-f\d]{24}$/.test(tenantId)) throw new Error('Cannot issue a scope for an invalid id');
  const scope = Object.freeze({ tenantId });
  issued.add(scope);
  return scope;
}

export function assertTenantScope(scope: TenantScope): void {
  if (typeof scope !== 'object' || scope === null || !issued.has(scope)) {
    throw new Error('Tenant-owned data was accessed without a verified tenant scope');
  }
}
