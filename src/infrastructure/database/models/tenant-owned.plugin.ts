import { Schema, Types, type Aggregate, type Query } from 'mongoose';

const unscopedQueries = new WeakSet<object>();

/**
 * Lets one identity-scoped query read across tenants, for example a user's own memberships.
 * ESLint limits where this may be imported.
 */
export function allowCrossTenant<Q extends object>(query: Q): Q {
  unscopedQueries.add(query);
  return query;
}

const QUERY_HOOKS = [
  'find',
  'findOne',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
  'replaceOne',
  'updateOne',
  'updateMany',
  'deleteOne',
  'deleteMany',
  'countDocuments',
  'distinct',
] as const;

const FORBIDDEN_STAGES = ['$lookup', '$graphLookup', '$unionWith', '$out', '$merge'];

const fail = (reason: string): never => {
  throw new Error(`Tenant isolation: ${reason}`);
};

const hasKey = (value: unknown, keys: string[]): boolean => {
  if (Array.isArray(value)) return value.some((entry) => hasKey(entry, keys));
  if (typeof value !== 'object' || value === null || value instanceof Types.ObjectId) return false;
  if (value instanceof Date) return false;
  return Object.entries(value).some(([key, child]) => keys.includes(key) || hasKey(child, keys));
};

/**
 * Second line of defence behind TenantScopedRepository: a query on a tenant-owned collection
 * without an exact tenantId fails even when someone bypasses the repository.
 * `allowPlatform` also accepts an explicit null, which matches platform-level records only.
 */
export function tenantOwned(schema: Schema, options: { allowPlatform?: boolean } = {}): void {
  const allowPlatform = options.allowPlatform ?? false;
  schema.add({
    tenantId: allowPlatform
      ? { type: Schema.Types.ObjectId, default: null, immutable: true }
      : { type: Schema.Types.ObjectId, required: true, immutable: true },
  });

  const isScope = (value: unknown) =>
    value instanceof Types.ObjectId || (allowPlatform && value === null);

  schema.pre(
    [...QUERY_HOOKS] as never,
    function (this: Query<unknown, unknown>) {
      const update: unknown = this.getUpdate();
      if (update && hasKey(update, ['tenantId'])) fail('tenantId cannot be changed');
      if (unscopedQueries.has(this)) return;
      if (!isScope(this.getFilter().tenantId)) fail('the query has no tenant scope');
    } as never,
  );
  schema.pre('estimatedDocumentCount', () => fail('estimated counts cannot be scoped'));
  schema.pre('aggregate', function (this: Aggregate<unknown>) {
    const pipeline = this.pipeline() as unknown as Record<string, Record<string, unknown>>[];
    if (!isScope(pipeline[0]?.$match?.tenantId)) fail('the aggregation has no tenant scope');
    if (hasKey(pipeline, FORBIDDEN_STAGES)) fail('the aggregation reads or writes elsewhere');
  });
  schema.pre('bulkWrite', () => fail('bulk writes are not supported'));
  schema.pre('save', function () {
    if (!this.isNew) fail('use a scoped update instead of save()');
  });
}

/** For audit records: any update or delete fails. */
export function appendOnly(schema: Schema): void {
  schema.pre(
    [
      'updateOne',
      'updateMany',
      'replaceOne',
      'findOneAndUpdate',
      'findOneAndReplace',
      'findOneAndDelete',
      'deleteOne',
      'deleteMany',
    ] as never,
    (() => {
      throw new Error('This collection is append-only');
    }) as never,
  );
}
