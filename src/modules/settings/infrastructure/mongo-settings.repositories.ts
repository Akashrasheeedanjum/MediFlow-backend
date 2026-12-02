import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { conflict } from '../../../core/contracts/domain-error';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { isDuplicateKey, oid } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import {
  DEFAULT_COMPANY_SETTINGS,
  DEFAULT_EXPIRY_WINDOWS,
  type CompanySettings,
  type CompanySettingsRepository,
  type StoredCompanySettings,
} from '../domain/company-settings';
import type {
  DocumentCounterRepository,
  DocumentSeries,
  DocumentSeriesRepository,
  DocumentType,
} from '../domain/document-number';
import type { TaxClass, TaxClassDetails, TaxClassRepository, TaxClassStatus } from '../domain/tax';
import {
  COMPANY_SETTINGS_MODEL,
  DOCUMENT_COUNTER_MODEL,
  DOCUMENT_SERIES_MODEL,
  TAX_CLASS_MODEL,
  type CompanySettingsRecord,
  type DocumentCounterRecord,
  type DocumentSeriesRecord,
  type TaxClassRecord,
} from './settings.schemas';

const toSettings = (row: CompanySettingsRecord): StoredCompanySettings => ({
  currency: row.currency,
  timeZone: row.timeZone,
  pricesIncludeTax: row.pricesIncludeTax,
  taxRounding: row.taxRounding,
  expiryWindows: row.expiryWindows?.length ? [...row.expiryWindows] : DEFAULT_EXPIRY_WINDOWS,
  currencyLocked: row.currencyLocked === true,
});

@Injectable()
export class MongoCompanySettingsRepository
  extends TenantScopedRepository<CompanySettingsRecord>
  implements CompanySettingsRepository
{
  constructor(@InjectModel(COMPANY_SETTINGS_MODEL) model: Model<CompanySettingsRecord>) {
    super(model);
  }

  async get(scope: TenantScope) {
    const row = await this.findOneIn(scope, {});
    return row ? toSettings(row) : DEFAULT_COMPANY_SETTINGS;
  }

  async save(scope: TenantScope, settings: CompanySettings) {
    const { currency, timeZone, pricesIncludeTax, taxRounding } = settings;
    const expiryWindows = [...settings.expiryWindows];
    const values = { currency, timeZone, pricesIncludeTax, taxRounding, expiryWindows };
    const row = await this.updateOneIn(scope, {}, values, true);
    return toSettings(row!);
  }

  async lockCurrency(scope: TenantScope, currency: string) {
    const before = await this.findOneIn(scope, { currency });
    if (!before) return { matched: false, wasLocked: false };
    const values = { currencyLocked: true, currencyLockCheckedAt: new Date() };
    const row = await this.updateOneIn(scope, { _id: before._id, currency }, values);
    return { matched: row !== null, wasLocked: before.currencyLocked === true };
  }
}

const toTaxClass = (row: Stored<TaxClassRecord>): TaxClass => ({
  id: row._id.toHexString(),
  code: row.code,
  name: row.name,
  rate: row.rate,
  status: row.status,
  isDefault: row.isDefault,
  createdAt: row.createdAt,
});
const orNull = (row: Stored<TaxClassRecord> | null) => (row ? toTaxClass(row) : null);

@Injectable()
export class MongoTaxClassRepository
  extends TenantScopedRepository<TaxClassRecord>
  implements TaxClassRepository
{
  constructor(@InjectModel(TAX_CLASS_MODEL) model: Model<TaxClassRecord>) {
    super(model);
  }

  async list(scope: TenantScope) {
    return (await this.findIn(scope, {})).map(toTaxClass);
  }

  async findById(scope: TenantScope, id: string) {
    return orNull(await this.findOneIn(scope, { _id: oid(id) }));
  }

  async create(scope: TenantScope, { code, name, rate }: TaxClassDetails & { code: string }) {
    try {
      return toTaxClass(await this.insertIn(scope, { code, name, rate }));
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('TAX_CLASS_CODE_TAKEN', 'This code is in use');
      throw error;
    }
  }

  async update(scope: TenantScope, id: string, { name, rate }: TaxClassDetails) {
    return orNull(await this.updateOneIn(scope, { _id: oid(id) }, { name, rate }));
  }

  async setStatus(scope: TenantScope, id: string, status: TaxClassStatus) {
    const change = status === 'inactive' ? { status, isDefault: false } : { status };
    return orNull(await this.updateOneIn(scope, { _id: oid(id) }, change));
  }

  /** Call inside a transaction: unmarking and marking must happen together. */
  async makeDefault(scope: TenantScope, id: string) {
    const target = await this.findOneIn(scope, { _id: oid(id), status: 'active' });
    if (!target) return null;
    await this.updateManyIn(
      scope,
      { isDefault: true, _id: { $ne: target._id } },
      { isDefault: false },
    );
    return orNull(await this.updateOneIn(scope, { _id: target._id }, { isDefault: true }));
  }
}

@Injectable()
export class MongoDocumentSeriesRepository
  extends TenantScopedRepository<DocumentSeriesRecord>
  implements DocumentSeriesRepository
{
  constructor(@InjectModel(DOCUMENT_SERIES_MODEL) model: Model<DocumentSeriesRecord>) {
    super(model);
  }

  async list(scope: TenantScope): Promise<DocumentSeries[]> {
    return (await this.findIn(scope, {})).map(({ type, prefix, padding, perLocation }) => ({
      type,
      prefix,
      padding,
      perLocation,
    }));
  }

  async save(scope: TenantScope, { type, prefix, padding, perLocation }: DocumentSeries) {
    await this.updateOneIn(scope, { type }, { prefix, padding, perLocation }, true);
  }
}

@Injectable()
export class MongoDocumentCounterRepository
  extends TenantScopedRepository<DocumentCounterRecord>
  implements DocumentCounterRepository
{
  constructor(@InjectModel(DOCUMENT_COUNTER_MODEL) model: Model<DocumentCounterRecord>) {
    super(model);
  }

  async increment(scope: TenantScope, type: DocumentType, locationId: string | null) {
    const where = { type, locationId: locationId ? oid(locationId) : null };
    return (await this.incrementIn(scope, where, { value: 1 })).value;
  }
}
