import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { conflict } from '../../../../core/contracts/domain-error';
import type { TenantScope } from '../../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../../infrastructure/database/models/schema.util';
import { isDuplicateKey, oid } from '../../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../../infrastructure/database/repositories/tenant-scoped.repository';
import type { PermissionDefinition } from '../../domain/constants/permission-catalog';
import type { Role, RoleInput } from '../../domain/entities/role';
import {
  PermissionRepository,
  PlatformRoleRepository,
  type TenantRoleRepository,
} from '../../domain/repositories/role.repository';
import {
  PERMISSION_MODEL,
  ROLE_MODEL,
  type PermissionRecord,
  type RoleRecord,
} from './access-control.schemas';

const toRole = (row: Stored<RoleRecord>): Role => ({
  id: row._id.toHexString(),
  key: row.key,
  name: row.name,
  permissions: [...row.permissions],
});
const orNull = (row: Stored<RoleRecord> | null) => (row ? toRole(row) : null);

@Injectable()
export class MongoTenantRoleRepository
  extends TenantScopedRepository<RoleRecord>
  implements TenantRoleRepository
{
  constructor(@InjectModel(ROLE_MODEL) roles: Model<RoleRecord>) {
    super(roles);
  }

  async list(scope: TenantScope) {
    return (await this.findIn(scope, {})).map(toRole);
  }

  async findById(scope: TenantScope, id: string) {
    return orNull(await this.findOneIn(scope, { _id: oid(id) }));
  }

  async findByIds(scope: TenantScope, ids: readonly string[]) {
    return (await this.findIn(scope, { _id: { $in: ids.map(oid) } })).map(toRole);
  }

  async findByKey(scope: TenantScope, key: string) {
    return orNull(await this.findOneIn(scope, { key }));
  }

  async create(scope: TenantScope, input: RoleInput) {
    try {
      return toRole(await this.insertIn(scope, { ...input }));
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('ROLE_EXISTS', 'A role with this key exists');
      throw error;
    }
  }

  async update(scope: TenantScope, id: string, changes: Pick<RoleInput, 'name' | 'permissions'>) {
    const { name, permissions } = changes;
    return orNull(await this.updateOneIn(scope, { _id: oid(id) }, { name, permissions }));
  }

  delete(scope: TenantScope, id: string) {
    return this.deleteOneIn(scope, { _id: oid(id) });
  }
}

@Injectable()
export class MongoPlatformRoleRepository extends PlatformRoleRepository {
  constructor(@InjectModel(ROLE_MODEL) private readonly roles: Model<RoleRecord>) {
    super();
  }

  async findByIds(ids: readonly string[]): Promise<Role[]> {
    const rows = await this.roles.find({ _id: { $in: ids.map(oid) }, tenantId: null }).lean();
    return rows.map((row) => toRole(row as unknown as Stored<RoleRecord>));
  }

  async upsert({ key, name, permissions }: RoleInput): Promise<Role> {
    const row = await this.roles
      .findOneAndUpdate(
        { key, tenantId: null },
        { $set: { name, permissions: [...permissions] } },
        { upsert: true, returnDocument: 'after', runValidators: true },
      )
      .lean();
    return toRole(row as unknown as Stored<RoleRecord>);
  }
}

@Injectable()
export class MongoPermissionRepository extends PermissionRepository {
  constructor(
    @InjectModel(PERMISSION_MODEL) private readonly permissions: Model<PermissionRecord>,
  ) {
    super();
  }

  async sync(catalog: readonly PermissionDefinition[]): Promise<void> {
    for (const { key, scope, description } of catalog) {
      await this.permissions.updateOne({ key }, { $set: { scope, description } }, { upsert: true });
    }
    await this.permissions.deleteMany({ key: { $nin: catalog.map(({ key }) => key) } });
  }

  async listTenantPermissions(): Promise<PermissionDefinition[]> {
    const rows = await this.permissions.find({ scope: 'tenant' }).sort({ key: 1 }).lean();
    return rows.map(({ key, scope, description }) => ({ key, scope, description }));
  }
}
