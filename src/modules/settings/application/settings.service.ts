import { Injectable } from '@nestjs/common';
import { conflict, DomainError } from '../../../core/contracts/domain-error';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { AuditLog } from '../../audit/domain/audit-log';
import {
  CompanySettingsRepository,
  isCurrency,
  isTimeZone,
  normalizeExpiryWindows,
  type CompanySettings,
  type StoredCompanySettings,
} from '../domain/company-settings';
import {
  DEFAULT_SERIES,
  DOCUMENT_TYPES,
  DocumentSeriesRepository,
  MAX_PADDING,
  MIN_PADDING,
  PREFIX_PATTERN,
  type DocumentSeries,
} from '../domain/document-number';

const invalid = (code: string, message: string) => new DomainError('validation', code, message);

export type SettingsInput = Omit<CompanySettings, 'expiryWindows'> & {
  expiryWindows?: readonly number[];
};

const EDITABLE: readonly (keyof CompanySettings)[] = [
  'currency',
  'timeZone',
  'pricesIncludeTax',
  'taxRounding',
  'expiryWindows',
];

@Injectable()
export class SettingsService {
  constructor(
    private readonly settings: CompanySettingsRepository,
    private readonly series: DocumentSeriesRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  get(scope: TenantScope): Promise<StoredCompanySettings> {
    return this.settings.get(scope);
  }

  /** Without `expiryWindows` the stored windows stay, so older clients keep working. */
  update(actor: TenantActor, input: SettingsInput): Promise<StoredCompanySettings> {
    if (input.currency !== null && !isCurrency(input.currency)) {
      throw invalid('INVALID_CURRENCY', 'Unknown currency');
    }
    if (!isTimeZone(input.timeZone)) throw invalid('INVALID_TIME_ZONE', 'Unknown time zone');
    const windows = input.expiryWindows ? normalizeExpiryWindows(input.expiryWindows) : undefined;
    if (windows === null) {
      throw invalid('INVALID_EXPIRY_WINDOWS', 'Use 1 to 5 different numbers of days, 1 to 730');
    }
    const scope = actor.tenant.scope;
    return this.transactions.run(async () => {
      const before = await this.settings.get(scope);
      // save() writes the same record as a currency lock, so the two cannot pass each other.
      if (before.currencyLocked && input.currency !== before.currency) {
        throw conflict('CURRENCY_LOCKED', 'Prices or costs exist, so the currency cannot change');
      }
      const saved = await this.settings.save(scope, {
        currency: input.currency,
        timeZone: input.timeZone,
        pricesIncludeTax: input.pricesIncludeTax,
        taxRounding: input.taxRounding,
        expiryWindows: windows ?? before.expiryWindows,
      });
      const changed = EDITABLE.filter(
        (key) => JSON.stringify(saved[key]) !== JSON.stringify(before[key]),
      );
      const entry = auditEntry(actor, 'settings.updated', 'settings', null, { changed });
      await this.audit.recordTenant(scope, entry);
      return saved;
    });
  }

  /** Every document type, with the company's own format or the default. */
  async listSeries(scope: TenantScope): Promise<DocumentSeries[]> {
    const stored = new Map((await this.series.list(scope)).map((s) => [s.type, s]));
    return DOCUMENT_TYPES.map((type) => stored.get(type) ?? DEFAULT_SERIES[type]);
  }

  /** The running number continues: a new format never restarts a counter. */
  updateSeries(actor: TenantActor, input: DocumentSeries): Promise<DocumentSeries> {
    if (!PREFIX_PATTERN.test(input.prefix)) throw invalid('INVALID_PREFIX', 'Invalid prefix');
    if (
      !Number.isInteger(input.padding) ||
      input.padding < MIN_PADDING ||
      input.padding > MAX_PADDING
    ) {
      throw invalid('INVALID_PADDING', 'Invalid number of digits');
    }
    const scope = actor.tenant.scope;
    return this.transactions.run(async () => {
      const all = await this.listSeries(scope);
      if (all.some(({ type, prefix }) => type !== input.type && prefix === input.prefix)) {
        throw conflict('PREFIX_TAKEN', 'Another document type uses this prefix');
      }
      await this.series.save(scope, input);
      const { type, prefix, padding, perLocation } = input;
      const entry = auditEntry(actor, 'numbering.updated', 'document-series', null, {
        type,
        prefix,
        padding,
        perLocation,
      });
      await this.audit.recordTenant(scope, entry);
      return input;
    });
  }
}
