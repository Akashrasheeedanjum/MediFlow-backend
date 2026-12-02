import type { Model, QueryFilter, UpdateQuery } from 'mongoose';
import type { Page, PageQuery } from '../../../core/contracts/pagination';
import { assertTenantScope, type TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../models/schema.util';
import { oid, sortOf } from './mongo.util';

type Conditions = Record<string, unknown>;

/** The only path to tenant-owned collections: every operation needs a verified scope. */
export abstract class TenantScopedRepository<T> {
  protected constructor(private readonly scopedModel: Model<T>) {}

  protected async findOneIn(scope: TenantScope, where: Conditions): Promise<Stored<T> | null> {
    return (await this.scopedModel.findOne(this.filter(scope, where)).lean()) as Stored<T> | null;
  }

  protected async findIn(scope: TenantScope, where: Conditions): Promise<Stored<T>[]> {
    const rows = await this.scopedModel.find(this.filter(scope, where)).sort({ _id: 1 }).lean();
    return rows as unknown as Stored<T>[];
  }

  protected async pageIn(
    scope: TenantScope,
    where: Conditions,
    query: PageQuery,
  ): Promise<Page<Stored<T>>> {
    const filter = this.filter(scope, where);
    const [rows, total] = await Promise.all([
      this.scopedModel
        .find(filter)
        .sort(sortOf(query))
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      this.scopedModel.countDocuments(filter),
    ]);
    return {
      items: rows as unknown as Stored<T>[],
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  /**
   * An aggregation that always starts with the company filter, which the schema guard requires.
   * Joins and writes to other collections stay refused by the guard.
   */
  protected aggregateIn<R>(
    scope: TenantScope,
    where: Conditions,
    stages: Record<string, unknown>[],
  ): Promise<R[]> {
    const pipeline = [{ $match: this.filter(scope, where) }, ...stages];
    return this.scopedModel.aggregate<R>(pipeline as never).exec();
  }

  protected countIn(scope: TenantScope, where: Conditions): Promise<number> {
    return this.scopedModel.countDocuments(this.filter(scope, where)).exec();
  }

  protected async insertIn(scope: TenantScope, values: Conditions): Promise<Stored<T>> {
    const created: unknown = await this.scopedModel.create([this.filter(scope, values)] as never);
    const [document] = created as [{ toObject(): Stored<T> }];
    return document.toObject();
  }

  /** Many new records of one company at once, each with the scope's company. */
  protected async insertManyIn(scope: TenantScope, values: readonly Conditions[]): Promise<void> {
    if (values.length === 0) return;
    await this.scopedModel.insertMany(values.map((v) => this.filter(scope, v)) as never[], {
      ordered: true,
    });
  }

  protected async updateOneIn(
    scope: TenantScope,
    where: Conditions,
    set: Conditions,
    upsert = false,
  ): Promise<Stored<T> | null> {
    const row = await this.scopedModel
      .findOneAndUpdate(this.filter(scope, where), { $set: set } as unknown as UpdateQuery<T>, {
        returnDocument: 'after',
        runValidators: true,
        upsert,
      })
      .lean();
    return row as Stored<T> | null;
  }

  /** Adds to numeric fields, and creates the record from `where` when it is missing. */
  protected async incrementIn(
    scope: TenantScope,
    where: Conditions,
    inc: Record<string, number>,
  ): Promise<Stored<T>> {
    const change = { $inc: inc } as unknown as UpdateQuery<T>;
    const options = { returnDocument: 'after', upsert: true } as const;
    const row = await this.scopedModel
      .findOneAndUpdate(this.filter(scope, where), change, options)
      .lean();
    return row as Stored<T>;
  }

  /**
   * Adds to numeric fields only where `where` matches, never creating a record. Null when nothing
   * matched, for example because `where` asks for enough stock.
   */
  protected async incrementIfIn(
    scope: TenantScope,
    where: Conditions,
    inc: Record<string, number>,
    set: Conditions = {},
  ): Promise<Stored<T> | null> {
    const change = { $inc: inc, ...(Object.keys(set).length > 0 && { $set: set }) };
    const row = await this.scopedModel
      .findOneAndUpdate(this.filter(scope, where), change as unknown as UpdateQuery<T>, {
        returnDocument: 'after',
      })
      .lean();
    return row as Stored<T> | null;
  }

  protected async unsetIn(
    scope: TenantScope,
    where: Conditions,
    field: string,
  ): Promise<Stored<T> | null> {
    const change = { $unset: { [field]: 1 } } as unknown as UpdateQuery<T>;
    const options = { returnDocument: 'after' } as const;
    const row = await this.scopedModel
      .findOneAndUpdate(this.filter(scope, where), change, options)
      .lean();
    return row as Stored<T> | null;
  }

  protected async updateManyIn(scope: TenantScope, where: Conditions, set: Conditions) {
    const change = { $set: set } as unknown as UpdateQuery<T>;
    await this.scopedModel.updateMany(this.filter(scope, where), change, { runValidators: true });
  }

  /** Like updateManyIn, and returns how many records matched. */
  protected async updateManyCountIn(
    scope: TenantScope,
    where: Conditions,
    set: Conditions,
  ): Promise<number> {
    const change = { $set: set } as unknown as UpdateQuery<T>;
    const result = await this.scopedModel.updateMany(this.filter(scope, where), change, {
      runValidators: true,
    });
    return result.matchedCount;
  }

  protected async deleteManyIn(scope: TenantScope, where: Conditions): Promise<number> {
    const result = await this.scopedModel.deleteMany(this.filter(scope, where));
    return result.deletedCount;
  }

  protected async deleteOneIn(scope: TenantScope, where: Conditions): Promise<boolean> {
    const result = await this.scopedModel.deleteOne(this.filter(scope, where));
    return result.deletedCount === 1;
  }

  private filter(scope: TenantScope, values: Conditions): QueryFilter<T> {
    assertTenantScope(scope);
    if ('tenantId' in values) throw new Error('tenantId comes from the scope only');
    return { ...values, tenantId: oid(scope.tenantId) };
  }
}
