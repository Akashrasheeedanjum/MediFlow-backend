import { Injectable } from '@nestjs/common';
import { forbidden } from '../../../core/contracts/domain-error';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type Actor } from '../../../core/tenancy/actor';
import { AuditLog } from '../../audit/domain/audit-log';
import { PlatformSettingsRepository, type PlatformSettings } from '../domain/platform-settings';

@Injectable()
export class PlatformSettingsService {
  constructor(
    private readonly settings: PlatformSettingsRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  get(): Promise<PlatformSettings> {
    return this.settings.get();
  }

  async assertSelfRegistration(): Promise<PlatformSettings> {
    const settings = await this.settings.get();
    if (!settings.selfRegistration) {
      throw forbidden('SELF_REGISTRATION_OFF', 'Registration is by invitation only');
    }
    return settings;
  }

  update(actor: Actor, settings: PlatformSettings): Promise<PlatformSettings> {
    return this.transactions.run(async () => {
      await this.settings.save(settings);
      await this.audit.recordPlatform(
        auditEntry(actor, 'platform.settings.changed', 'settings', null, { ...settings }),
      );
      return settings;
    });
  }
}
