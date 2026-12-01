import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { PageQuery } from '../../../core/contracts/pagination';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { oid, sortOf } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import type { AuditEntry, AuditLog, AuditRecord } from '../domain/audit-log';
import { AUDIT_MODEL, type AuditLogRecord } from './audit-log.schema';

const toRecord = (row: Stored<AuditLogRecord>): AuditRecord => ({
  id: row._id.toHexString(),
  action: row.action,
  actorId: row.actorId?.toHexString() ?? null,
  targetType: row.targetType,
  targetId: row.targetId,
  requestId: row.requestId,
  ip: row.ip,
  metadata: row.metadata,
  createdAt: row.createdAt,
});

const toValues = (entry: AuditEntry) => ({
  ...entry,
  actorId: entry.actorId ? oid(entry.actorId) : null,
});

@Injectable()
export class MongoAuditLog extends TenantScopedRepository<AuditLogRecord> implements AuditLog {
  constructor(@InjectModel(AUDIT_MODEL) private readonly logs: Model<AuditLogRecord>) {
    super(logs);
  }

  async recordTenant(scope: TenantScope, entry: AuditEntry) {
    await this.insertIn(scope, toValues(entry));
  }

  async recordPlatform(entry: AuditEntry) {
    await this.logs.create([{ ...toValues(entry), tenantId: null }]);
  }

  async pageTenant(scope: TenantScope, query: PageQuery<'createdAt'>, action?: string) {
    const page = await this.pageIn(scope, action ? { action } : {}, query);
    return { ...page, items: page.items.map(toRecord) };
  }

  async pagePlatform(query: PageQuery<'createdAt'>, action?: string) {
    const filter = { tenantId: null, ...(action ? { action } : {}) };
    const [rows, total] = await Promise.all([
      this.logs
        .find(filter)
        .sort(sortOf(query))
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      this.logs.countDocuments(filter),
    ]);
    const items = rows.map((row) => toRecord(row as unknown as Stored<AuditLogRecord>));
    return { items, total, page: query.page, limit: query.limit };
  }
}
