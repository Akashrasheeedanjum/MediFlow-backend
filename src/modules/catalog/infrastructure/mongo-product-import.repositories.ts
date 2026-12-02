import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { PageQuery } from '../../../core/contracts/pagination';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { oid } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import type {
  ImportRow,
  ImportRowStatus,
  ImportTotals,
  ProductImport,
  ProductImportRepository,
  ProductImportRowRepository,
  RowError,
} from '../domain/product-import';
import {
  PRODUCT_IMPORT_MODEL,
  PRODUCT_IMPORT_ROW_MODEL,
  type ProductImportRecord,
  type ProductImportRowRecord,
} from './product-import.schemas';

const toImport = (row: Stored<ProductImportRecord>): ProductImport => ({
  id: row._id.toHexString(),
  fileName: row.fileName,
  fileType: row.fileType,
  status: row.status,
  totals: {
    rows: row.totals.rows,
    valid: row.totals.valid,
    invalid: row.totals.invalid,
    imported: row.totals.imported,
    failed: row.totals.failed,
  },
  issues: { ...(row.issues ?? {}) },
  columns: [...(row.columns ?? [])],
  ignoredColumns: [...(row.ignoredColumns ?? [])],
  createdBy: row.createdBy.toHexString(),
  createdAt: row.createdAt,
  confirmedBy: row.confirmedBy?.toHexString() ?? null,
  confirmedAt: row.confirmedAt ?? null,
  completedAt: row.completedAt ?? null,
  failure: row.failure ?? null,
  leaseUntil: row.leaseUntil ?? null,
});

@Injectable()
export class MongoProductImportRepository
  extends TenantScopedRepository<ProductImportRecord>
  implements ProductImportRepository
{
  constructor(@InjectModel(PRODUCT_IMPORT_MODEL) model: Model<ProductImportRecord>) {
    super(model);
  }

  async create(scope: TenantScope, input: Parameters<ProductImportRepository['create']>[1]) {
    return toImport(
      await this.insertIn(scope, {
        ...input,
        issues: { ...input.issues },
        columns: [...input.columns],
        ignoredColumns: [...input.ignoredColumns],
        createdBy: oid(input.createdBy),
      }),
    );
  }

  async findById(scope: TenantScope, id: string) {
    const row = await this.findOneIn(scope, { _id: oid(id) });
    return row ? toImport(row) : null;
  }

  async page(scope: TenantScope, query: PageQuery<'createdAt'>) {
    const page = await this.pageIn(scope, {}, query);
    return { ...page, items: page.items.map(toImport) };
  }

  async acquire(scope: TenantScope, id: string, actorId: string, leaseUntil: Date, now: Date) {
    // One conditional write: of two confirmations at once, only one matches.
    const row = await this.updateOneIn(
      scope,
      {
        _id: oid(id),
        $or: [
          { status: 'validated' },
          { status: { $in: ['importing', 'failed'] }, leaseUntil: { $lt: now } },
        ],
      },
      {
        status: 'importing',
        leaseUntil,
        failure: null,
        confirmedBy: oid(actorId),
        confirmedAt: now,
      },
    );
    return row ? toImport(row) : null;
  }

  async renew(scope: TenantScope, id: string, leaseUntil: Date) {
    await this.updateOneIn(scope, { _id: oid(id), status: 'importing' }, { leaseUntil });
  }

  async finish(
    scope: TenantScope,
    id: string,
    status: 'completed' | 'failed',
    totals: ImportTotals,
    failure: string | null,
  ) {
    const row = await this.updateOneIn(
      scope,
      { _id: oid(id) },
      {
        status,
        totals,
        failure,
        // A failed import can be resumed at once.
        leaseUntil: status === 'failed' ? new Date(0) : null,
        completedAt: status === 'completed' ? new Date() : null,
      },
    );
    return row ? toImport(row) : null;
  }
}

const toRow = (row: Stored<ProductImportRowRecord>): ImportRow => ({
  id: row._id.toHexString(),
  rowNumber: row.rowNumber,
  status: row.status,
  values: { ...(row.values ?? {}) },
  errors: (row.problems ?? []).map(({ column, code, message }) => ({ column, code, message })),
  productId: row.productId?.toHexString() ?? null,
});

@Injectable()
export class MongoProductImportRowRepository
  extends TenantScopedRepository<ProductImportRowRecord>
  implements ProductImportRowRepository
{
  constructor(@InjectModel(PRODUCT_IMPORT_ROW_MODEL) model: Model<ProductImportRowRecord>) {
    super(model);
  }

  async insertMany(scope: TenantScope, importId: string, rows: readonly Omit<ImportRow, 'id'>[]) {
    const id = oid(importId);
    for (let at = 0; at < rows.length; at += 500) {
      await this.insertManyIn(
        scope,
        rows.slice(at, at + 500).map((row) => ({
          importId: id,
          rowNumber: row.rowNumber,
          status: row.status,
          values: { ...row.values },
          problems: row.errors.map((e) => ({ ...e })),
          productId: null,
        })),
      );
    }
  }

  async page(
    scope: TenantScope,
    importId: string,
    query: PageQuery<'rowNumber'>,
    statuses?: readonly ImportRowStatus[],
  ) {
    const where = {
      importId: oid(importId),
      ...(statuses && statuses.length > 0 && { status: { $in: [...statuses] } }),
    };
    const page = await this.pageIn(scope, where, query);
    return { ...page, items: page.items.map(toRow) };
  }

  async pending(scope: TenantScope, importId: string, limit: number) {
    const page = await this.pageIn(
      scope,
      { importId: oid(importId), status: 'valid' },
      { page: 1, limit, sortBy: 'rowNumber', sortOrder: 'asc' },
    );
    return page.items.map(toRow);
  }

  async markImported(scope: TenantScope, rowId: string, productId: string) {
    // Only a row still waiting: a row is never imported twice.
    const row = await this.updateOneIn(
      scope,
      { _id: oid(rowId), status: 'valid' },
      { status: 'imported', productId: oid(productId), problems: [] },
    );
    if (!row) throw new Error('The import row was already processed');
  }

  async markFailed(scope: TenantScope, rowId: string, errors: readonly RowError[]) {
    await this.updateOneIn(
      scope,
      { _id: oid(rowId), status: 'valid' },
      { status: 'failed', problems: errors.map((e) => ({ ...e })) },
    );
  }

  async count(scope: TenantScope, importId: string) {
    const counts: Record<ImportRowStatus, number> = {
      valid: 0,
      invalid: 0,
      imported: 0,
      failed: 0,
    };
    const rows = await this.aggregateIn<{ _id: ImportRowStatus; n: number }>(
      scope,
      { importId: oid(importId) },
      [{ $group: { _id: '$status', n: { $sum: 1 } } }],
    );
    for (const row of rows) counts[row._id] = row.n;
    return counts;
  }
}
