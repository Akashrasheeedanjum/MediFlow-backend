import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { conflict } from '../../../core/contracts/domain-error';
import type { PageQuery } from '../../../core/contracts/pagination';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { isDuplicateKey, oid } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import { fromStoredValues, toStoredValues } from '../../custom-fields/infrastructure/stored-values';
import type { Brand, BrandFilter, BrandRepository } from '../domain/brand';
import type {
  Category,
  CategoryPlacement,
  CategoryRepository,
  CategoryWrite,
} from '../domain/category';
import { cleanName, literalPattern, nameKey, type ActiveStatus } from '../domain/common';
import { STARTER_UNITS, type Unit, type UnitRepository } from '../domain/unit';
import {
  BRAND_MODEL,
  CATEGORY_MODEL,
  UNIT_MODEL,
  type BrandRecord,
  type CategoryRecord,
  type UnitRecord,
} from './catalog.schemas';

async function unique<T>(work: Promise<T>, code: string, message: string): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict(code, message);
    throw error;
  }
}

const touch = () => ({ lastReferencedAt: new Date() });

const toUnit = (row: Stored<UnitRecord>): Unit => ({
  id: row._id.toHexString(),
  code: row.code,
  name: row.name,
  status: row.status,
  createdAt: row.createdAt,
});

@Injectable()
export class MongoUnitRepository
  extends TenantScopedRepository<UnitRecord>
  implements UnitRepository
{
  constructor(@InjectModel(UNIT_MODEL) model: Model<UnitRecord>) {
    super(model);
  }

  async list(scope: TenantScope, status?: ActiveStatus) {
    const rows = await this.findIn(scope, status ? { status } : {});
    return rows.map(toUnit).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  }

  async findById(scope: TenantScope, id: string) {
    const row = await this.findOneIn(scope, { _id: oid(id) });
    return row ? toUnit(row) : null;
  }

  count(scope: TenantScope) {
    return this.countIn(scope, {});
  }

  async create(scope: TenantScope, { code, name }: { code: string; name: string }) {
    const row = await unique(
      this.insertIn(scope, { code, name: cleanName(name) }),
      'UNIT_CODE_TAKEN',
      'This unit code is in use',
    );
    return toUnit(row);
  }

  async createStarter(scope: TenantScope) {
    const existing = new Set((await this.findIn(scope, {})).map(({ code }) => code));
    for (const { code, name } of STARTER_UNITS) {
      if (!existing.has(code)) await this.insertIn(scope, { code, name });
    }
  }

  async rename(scope: TenantScope, id: string, name: string) {
    const row = await this.updateOneIn(scope, { _id: oid(id) }, { name: cleanName(name) });
    return row ? toUnit(row) : null;
  }

  async setStatus(scope: TenantScope, id: string, status: ActiveStatus) {
    const row = await this.updateOneIn(scope, { _id: oid(id) }, { status });
    return row ? toUnit(row) : null;
  }

  touchActive(scope: TenantScope, ids: readonly string[]) {
    const where = { _id: { $in: ids.map(oid) }, status: 'active' };
    return this.updateManyCountIn(scope, where, touch());
  }
}

const toBrand = (row: Stored<BrandRecord>): Brand => ({
  id: row._id.toHexString(),
  name: row.name,
  status: row.status,
  createdAt: row.createdAt,
});

const brandTaken = <T>(work: Promise<T>) =>
  unique(work, 'BRAND_NAME_TAKEN', 'A brand with this name exists already');

@Injectable()
export class MongoBrandRepository
  extends TenantScopedRepository<BrandRecord>
  implements BrandRepository
{
  constructor(@InjectModel(BRAND_MODEL) model: Model<BrandRecord>) {
    super(model);
  }

  async page(scope: TenantScope, query: PageQuery<'name' | 'createdAt'>, filter: BrandFilter) {
    const where = {
      ...(filter.status && { status: filter.status }),
      ...(filter.q && { nameKey: { $regex: literalPattern(nameKey(filter.q)) } }),
    };
    const sorted = { ...query, sortBy: query.sortBy === 'name' ? 'nameKey' : query.sortBy };
    const page = await this.pageIn(scope, where, sorted);
    return { ...page, items: page.items.map(toBrand) };
  }

  async findById(scope: TenantScope, id: string) {
    const row = await this.findOneIn(scope, { _id: oid(id) });
    return row ? toBrand(row) : null;
  }

  async create(scope: TenantScope, name: string) {
    const values = { name: cleanName(name), nameKey: nameKey(name) };
    return toBrand(await brandTaken(this.insertIn(scope, values)));
  }

  async rename(scope: TenantScope, id: string, name: string) {
    const values = { name: cleanName(name), nameKey: nameKey(name) };
    const row = await brandTaken(this.updateOneIn(scope, { _id: oid(id) }, values));
    return row ? toBrand(row) : null;
  }

  async setStatus(scope: TenantScope, id: string, status: ActiveStatus) {
    const row = await this.updateOneIn(scope, { _id: oid(id) }, { status });
    return row ? toBrand(row) : null;
  }

  touchActive(scope: TenantScope, ids: readonly string[]) {
    const where = { _id: { $in: ids.map(oid) }, status: 'active' };
    return this.updateManyCountIn(scope, where, touch());
  }
}

const toCategory = (row: Stored<CategoryRecord>): Category => ({
  id: row._id.toHexString(),
  name: row.name,
  description: row.description,
  parentId: row.parentId?.toHexString() ?? null,
  ancestorIds: row.ancestorIds.map((id) => id.toHexString()),
  depth: row.depth,
  status: row.status,
  customFields: fromStoredValues(row.customFields),
  createdAt: row.createdAt,
});

const categoryTaken = <T>(work: Promise<T>) =>
  unique(work, 'CATEGORY_NAME_TAKEN', 'This name is used by another category at this place');

const placementOf = ({ parentId, ancestorIds, depth }: CategoryPlacement) => ({
  parentId: parentId ? oid(parentId) : null,
  ancestorIds: ancestorIds.map(oid),
  depth,
});

@Injectable()
export class MongoCategoryRepository
  extends TenantScopedRepository<CategoryRecord>
  implements CategoryRepository
{
  constructor(@InjectModel(CATEGORY_MODEL) model: Model<CategoryRecord>) {
    super(model);
  }

  async list(scope: TenantScope, status?: ActiveStatus) {
    return (await this.findIn(scope, status ? { status } : {})).map(toCategory);
  }

  async findById(scope: TenantScope, id: string) {
    const row = await this.findOneIn(scope, { _id: oid(id) });
    return row ? toCategory(row) : null;
  }

  count(scope: TenantScope) {
    return this.countIn(scope, {});
  }

  async descendants(scope: TenantScope, id: string) {
    return (await this.findIn(scope, { ancestorIds: oid(id) })).map(toCategory);
  }

  countActiveChildren(scope: TenantScope, id: string) {
    return this.countIn(scope, { parentId: oid(id), status: 'active' });
  }

  async create(scope: TenantScope, input: CategoryWrite) {
    const values = {
      name: cleanName(input.name),
      nameKey: nameKey(input.name),
      description: input.description.trim(),
      ...placementOf(input),
      customFields: toStoredValues(input.customFields),
    };
    return toCategory(await categoryTaken(this.insertIn(scope, values)));
  }

  async update(scope: TenantScope, id: string, input: CategoryWrite) {
    const values = {
      name: cleanName(input.name),
      nameKey: nameKey(input.name),
      description: input.description.trim(),
      ...placementOf(input),
      customFields: toStoredValues(input.customFields),
    };
    const row = await categoryTaken(this.updateOneIn(scope, { _id: oid(id) }, values));
    return row ? toCategory(row) : null;
  }

  async setAncestors(
    scope: TenantScope,
    id: string,
    { ancestorIds, depth }: Pick<CategoryPlacement, 'ancestorIds' | 'depth'>,
  ) {
    await this.updateOneIn(scope, { _id: oid(id) }, { ancestorIds: ancestorIds.map(oid), depth });
  }

  async setStatus(scope: TenantScope, id: string, status: ActiveStatus) {
    const row = await this.updateOneIn(scope, { _id: oid(id) }, { status });
    return row ? toCategory(row) : null;
  }

  touchActive(scope: TenantScope, ids: readonly string[]) {
    const where = { _id: { $in: ids.map(oid) }, status: 'active' };
    return this.updateManyCountIn(scope, where, touch());
  }
}
