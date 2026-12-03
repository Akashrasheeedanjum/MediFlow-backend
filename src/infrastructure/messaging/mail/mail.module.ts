import { Global, Module } from '@nestjs/common';
import { emailConfig, type EmailConfig } from '../../../config/namespaces/email.config';
import { securityConfig, type SecurityConfig } from '../../../config/namespaces/security.config';
import { Mailer } from '../../../core/contracts/mailer';
import { EmailProvider } from './email-provider';
import { createEmailProvider } from './email-provider.factory';
import { EmailService } from './email.service';

@Global()
@Module({
  providers: [
    {
      provide: EmailProvider,
      inject: [emailConfig.KEY],
      useFactory: (config: EmailConfig) => createEmailProvider(config),
    },
    {
      provide: Mailer,
      inject: [EmailProvider, securityConfig.KEY],
      // Links lead to the web app: the first CORS origin.
      useFactory: (provider: EmailProvider, security: SecurityConfig): Mailer =>
        new EmailService(provider, security.corsOrigins[0] ?? ''),
    },
  ],
  exports: [Mailer],
})
export class MailModule {}
