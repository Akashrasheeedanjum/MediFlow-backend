import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { conflict } from '../../../../core/contracts/domain-error';
import type { PageQuery } from '../../../../core/contracts/pagination';
import { assertTenantScope, type TenantScope } from '../../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../../infrastructure/database/models/schema.util';
import { allowCrossTenant } from '../../../../infrastructure/database/models/tenant-owned.plugin';
import {
  isDuplicateKey,
  oid,
  sortOf,
} from '../../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../../infrastructure/database/repositories/tenant-scoped.repository';
import type { Invitation, NewInvitation, NewTenant, Tenant } from '../../domain/entities/tenant';
import {
  TenantRepository,
  type InvitationRepository,
} from '../../domain/repositories/tenant.repository';
import {
  fromAssignments,
  toAssignments,
} from '../../../access-control/infrastructure/persistence/assignment';
import {
  INVITATION_MODEL,
  TENANT_MODEL,
  type InvitationRecord,
  type TenantRecord,
} from './tenancy.schemas';

const toTenant = (input: unknown): Tenant => {
  const row = input as Stored<TenantRecord>;
  return {
    id: row._id.toHexString(),
    name: row.name,
    slug: row.slug,
    status: row.status,
    adminEmail: row.adminEmail,
    ownerAssignedAt: row.ownerAssignedAt,
    createdAt: row.createdAt,
  };
};

const toInvitation = (row: Stored<InvitationRecord>): Invitation => ({
  id: row._id.toHexString(),
  tenantId: row.tenantId.toHexString(),
  email: row.email,
  assignments: toAssignments(row.assignments),
  status: row.status,
  expiresAt: row.expiresAt,
  createdAt: row.createdAt,
});

@Injectable()
export class MongoTenantRepository extends TenantRepository {
  constructor(@InjectModel(TENANT_MODEL) private readonly tenants: Model<TenantRecord>) {
    super();
  }

  async create(input: NewTenant): Promise<Tenant> {
    try {
      const [created] = await this.tenants.create([{ ...input }]);
      return toTenant(created);
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('SLUG_TAKEN', 'This slug is already in use');
      throw error;
    }
  }

  async findById(id: string) {
    const row = await this.tenants.findOne({ _id: oid(id) }).lean();
    return row ? toTenant(row) : null;
  }

  async findByIds(ids: readonly string[]) {
    return (await this.tenants.find({ _id: { $in: ids.map(oid) } }).lean()).map(toTenant);
  }

  async page(query: PageQuery<'createdAt' | 'name'>, status?: Tenant['status']) {
    const filter = status ? { status } : {};
    const [rows, total] = await Promise.all([
      this.tenants
        .find(filter)
        .sort(sortOf(query))
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      this.tenants.countDocuments(filter),
    ]);
    return { items: rows.map(toTenant), total, page: query.page, limit: query.limit };
  }

  async setStatus(id: string, status: Tenant['status']) {
    const row = await this.tenants
      .findOneAndUpdate({ _id: oid(id) }, { $set: { status } }, { returnDocument: 'after' })
      .lean();
    return row ? toTenant(row) : null;
  }

  async setAdminEmailIfUnowned(id: string, adminEmail: string) {
    const row = await this.tenants
      .findOneAndUpdate(
        { _id: oid(id), ownerAssignedAt: null },
        { $set: { adminEmail }, $inc: { ownershipVersion: 1 } },
        { returnDocument: 'after' },
      )
      .lean();
    return row ? toTenant(row) : null;
  }

  async markOwnerAssigned(scope: TenantScope, now: Date) {
    assertTenantScope(scope);
    await this.tenants.updateOne(
      { _id: oid(scope.tenantId), ownerAssignedAt: null },
      { $set: { ownerAssignedAt: now }, $inc: { ownershipVersion: 1 } },
    );
  }

  async lockOwnership(scope: TenantScope) {
    assertTenantScope(scope);
    await this.tenants.updateOne({ _id: oid(scope.tenantId) }, { $inc: { ownershipVersion: 1 } });
  }
}

@Injectable()
export class MongoInvitationRepository
  extends TenantScopedRepository<InvitationRecord>
  implements InvitationRepository
{
  constructor(
    @InjectModel(INVITATION_MODEL) private readonly invitations: Model<InvitationRecord>,
  ) {
    super(invitations);
  }

  async page(scope: TenantScope, query: PageQuery<'createdAt'>) {
    const page = await this.pageIn(scope, {}, query);
    return { ...page, items: page.items.map(toInvitation) };
  }

  async replacePending(scope: TenantScope, input: NewInvitation) {
    const pending = { email: input.email, status: 'pending' };
    await this.updateOneIn(scope, pending, { status: 'revoked' });
    const { email, tokenHash, expiresAt } = input;
    try {
      const row = await this.insertIn(scope, {
        email,
        tokenHash,
        expiresAt,
        assignments: fromAssignments(input.assignments),
        invitedBy: oid(input.invitedBy),
      });
      return toInvitation(row);
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw conflict('INVITATION_EXISTS', 'An invitation for this email is already pending');
      }
      throw error;
    }
  }

  async close(scope: TenantScope, id: string, status: 'accepted' | 'revoked') {
    const where = { _id: oid(id), status: 'pending' };
    return (await this.updateOneIn(scope, where, { status })) !== null;
  }

  async revokeAllPending(scope: TenantScope) {
    await this.updateManyIn(scope, { status: 'pending' }, { status: 'revoked' });
  }

  async findPendingByToken(tokenHash: string, now: Date) {
    const query = this.invitations.findOne({
      tokenHash,
      status: 'pending',
      expiresAt: { $gt: now },
    });
    const row = await allowCrossTenant(query).lean();
    return row ? toInvitation(row as unknown as Stored<InvitationRecord>) : null;
  }
}
