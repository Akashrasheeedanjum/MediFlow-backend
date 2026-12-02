import { Injectable } from '@nestjs/common';
import { conflict, DomainError } from '../../../core/contracts/domain-error';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import { AuditLog } from '../../audit/domain/audit-log';
import { CompanySettingsRepository, currencyDigits } from '../domain/company-settings';

export interface LockedCurrency {
  readonly code: string;
  readonly digits: number;
}

/**
 * Amounts are integers in the minor unit of one currency. Once the first price or cost exists,
 * that currency is fixed for the company, so stored amounts are never read in another currency.
 */
@Injectable()
export class CurrencyLockService {
  constructor(
    private readonly settings: CompanySettingsRepository,
    private readonly audit: AuditLog,
  ) {}

  /**
   * Call inside the transaction that saves an amount. `expected` is the currency the amounts were
   * entered in. The settings record is written, so a concurrent change of the currency and this
   * save cannot both commit: one transaction is retried and then sees the other's result.
   */
  async lockFor(actor: TenantActor, expected: string | null): Promise<LockedCurrency> {
    const scope = actor.tenant.scope;
    const { currency } = await this.settings.get(scope);
    if (!currency) {
      throw new DomainError(
        'validation',
        'CURRENCY_REQUIRED',
        'Choose the company currency before entering prices or costs',
      );
    }
    if (expected !== currency) {
      throw conflict('CURRENCY_MISMATCH', 'The amounts were entered in another currency');
    }
    const { matched, wasLocked } = await this.settings.lockCurrency(scope, currency);
    if (!matched) throw conflict('CURRENCY_MISMATCH', 'The company currency changed meanwhile');
    if (!wasLocked) {
      const entry = auditEntry(actor, 'settings.currency-locked', 'settings', null, { currency });
      await this.audit.recordTenant(scope, entry);
    }
    return { code: currency, digits: currencyDigits(currency) };
  }
}
