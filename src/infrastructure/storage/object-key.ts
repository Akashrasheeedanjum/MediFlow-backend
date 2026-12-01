import { randomUUID } from 'node:crypto';
import { notFound } from '../../core/contracts/domain-error';
import { assertTenantScope, type TenantScope } from '../../core/tenancy/tenant-scope';

/** For every FileStorage adapter: the company part of a key comes from the scope only. */
export function createObjectKey(scope: TenantScope): string {
  assertTenantScope(scope);
  return `${scope.tenantId}/${randomUUID()}`;
}

export function assertOwnKey(scope: TenantScope, key: string): void {
  assertTenantScope(scope);
  const [tenantId, name, ...rest] = key.split('/');
  if (tenantId !== scope.tenantId || rest.length > 0 || !/^[a-f\d-]{36}$/.test(name ?? '')) {
    throw notFound('File');
  }
}
