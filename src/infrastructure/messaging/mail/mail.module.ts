import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Global, Logger, Module } from '@nestjs/common';
import { appConfig, type AppConfig } from '../../../config/namespaces/app.config';
import { securityConfig, type SecurityConfig } from '../../../config/namespaces/security.config';
import { Mailer, type MailMessage } from '../../../core/contracts/mailer';
import { linkFor } from './mail-link';

const logger = new Logger('Mailer');

/** Development only: writes each message to .mail/ so that links can be followed by hand. */
class FileMailer extends Mailer {
  constructor(private readonly appUrl: string) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    const folder = join(process.cwd(), '.mail');
    await mkdir(folder, { recursive: true });
    const file = join(folder, `${Date.now()}-${message.template}-${randomUUID()}.json`);
    await writeFile(
      file,
      JSON.stringify({ ...message, link: linkFor(this.appUrl, message) }, null, 2),
    );
    logger.log(`Development email written to ${file}`);
  }
}

/** Stands in until an email provider is chosen. Nothing is delivered. */
class UnconfiguredMailer extends Mailer {
  send(message: MailMessage): Promise<void> {
    logger.error(`No email provider is configured; "${message.template}" was not sent`);
    return Promise.resolve();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: Mailer,
      inject: [appConfig.KEY, securityConfig.KEY],
      useFactory: (config: AppConfig, security: SecurityConfig): Mailer =>
        config.environment === 'development'
          ? new FileMailer(security.corsOrigins[0] ?? '')
          : new UnconfiguredMailer(),
    },
  ],
  exports: [Mailer],
})
export class MailModule {}
