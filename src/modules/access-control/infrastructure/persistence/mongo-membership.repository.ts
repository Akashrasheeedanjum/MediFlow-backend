import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { PageQuery } from '../../../../core/contracts/pagination';
import type { TenantScope } from '../../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../../infrastructure/database/models/schema.util';
import { allowCrossTenant } from '../../../../infrastructure/database/models/tenant-owned.plugin';
import { oid } from '../../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../../infrastructure/database/repositories/tenant-scoped.repository';
import type { Membership } from '../../domain/entities/membership';
import {
  MembershipDirectory,
  type TenantMembershipRepository,
} from '../../domain/repositories/membership.repository';
import { MEMBERSHIP_MODEL, type MembershipRecord } from './access-control.schemas';

const toMembership = (row: Stored<MembershipRecord>): Membership => ({
  id: row._id.toHexString(),
  tenantId: row.tenantId.toHexString(),
  userId: row.userId.toHexString(),
  roleIds: row.roleIds.map((id) => id.toHexString()),
  status: row.status,
  createdAt: row.createdAt,
});
const orNull = (row: Stored<MembershipRecord> | null) => (row ? toMembership(row) : null);

@Injectable()
export class MongoTenantMembershipRepository
  extends TenantScopedRepository<MembershipRecord>
  implements TenantMembershipRepository
{
  constructor(@InjectModel(MEMBERSHIP_MODEL) memberships: Model<MembershipRecord>) {
    super(memberships);
  }

  async page(scope: TenantScope, query: PageQuery<'createdAt'>, status?: Membership['status']) {
    const page = await this.pageIn(scope, status ? { status } : {}, query);
    return { ...page, items: page.items.map(toMembership) };
  }

  async findById(scope: TenantScope, id: string) {
    return orNull(await this.findOneIn(scope, { _id: oid(id) }));
  }

  async findByUser(scope: TenantScope, userId: string) {
    return orNull(await this.findOneIn(scope, { userId: oid(userId) }));
  }

  async activate(scope: TenantScope, userId: string, roleIds: readonly string[]) {
    const row = await this.updateOneIn(
      scope,
      { userId: oid(userId) },
      { status: 'active', roleIds: roleIds.map(oid) },
      true,
    );
    if (!row) throw new Error('Membership upsert returned nothing');
    return toMembership(row);
  }

  async setRoles(scope: TenantScope, id: string, roleIds: readonly string[]) {
    const where = { _id: oid(id), status: 'active' };
    return orNull(await this.updateOneIn(scope, where, { roleIds: roleIds.map(oid) }));
  }

  async revoke(scope: TenantScope, id: string) {
    const where = { _id: oid(id), status: 'active' };
    return (await this.updateOneIn(scope, where, { status: 'revoked', roleIds: [] })) !== null;
  }

  countActiveWithRole(scope: TenantScope, roleId: string) {
    return this.countIn(scope, { roleIds: oid(roleId), status: 'active' });
  }
}

@Injectable()
export class MongoMembershipDirectory extends MembershipDirectory {
  constructor(
    @InjectModel(MEMBERSHIP_MODEL) private readonly memberships: Model<MembershipRecord>,
  ) {
    super();
  }

  async findActive(userId: string, tenantId: string): Promise<Membership | null> {
    const row = await this.memberships
      .findOne({ userId: oid(userId), tenantId: oid(tenantId), status: 'active' })
      .lean();
    return orNull(row as unknown as Stored<MembershipRecord> | null);
  }

  async listActive(userId: string): Promise<Membership[]> {
    const query = this.memberships.find({ userId: oid(userId), status: 'active' });
    const rows = await allowCrossTenant(query).sort({ _id: 1 }).lean();
    return rows.map((row) => toMembership(row as unknown as Stored<MembershipRecord>));
  }
}
