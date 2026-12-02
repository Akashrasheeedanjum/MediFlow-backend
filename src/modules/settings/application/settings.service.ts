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
  type CompanySettings,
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

@Injectable()
export class SettingsService {
  constructor(
    private readonly settings: CompanySettingsRepository,
    private readonly series: DocumentSeriesRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  get(scope: TenantScope): Promise<CompanySettings> {
    return this.settings.get(scope);
  }

  update(actor: TenantActor, input: CompanySettings): Promise<CompanySettings> {
    if (input.currency !== null && !isCurrency(input.currency)) {
      throw invalid('INVALID_CURRENCY', 'Unknown currency');
    }
    if (!isTimeZone(input.timeZone)) throw invalid('INVALID_TIME_ZONE', 'Unknown time zone');
    const scope = actor.tenant.scope;
    return this.transactions.run(async () => {
      const before = await this.settings.get(scope);
      const saved = await this.settings.save(scope, input);
      const changed = (Object.keys(saved) as (keyof CompanySettings)[]).filter(
        (key) => saved[key] !== before[key],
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
