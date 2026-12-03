import { join } from 'node:path';
import type { EmailConfig } from '../../../config/namespaces/email.config';
import type { EmailProviderName } from '../../../config/validation/env.schema';
import type { EmailProvider } from './email-provider';
import { DisabledEmailProvider } from './providers/disabled-email.provider';
import { FileEmailProvider } from './providers/file-email.provider';
import { ResendEmailProvider } from './providers/resend-email.provider';

/**
 * The one place that maps EMAIL_PROVIDER to an adapter. A new provider needs an entry here, its
 * name in EMAIL_PROVIDERS (env.schema.ts) and its own variables; nothing else changes.
 */
const ADAPTERS: Record<EmailProviderName, (config: EmailConfig) => EmailProvider> = {
  resend: (config) =>
    new ResendEmailProvider({
      apiKey: config.resend.apiKey ?? '',
      from: config.from ?? '',
      replyTo: config.replyTo,
    }),
  file: () => new FileEmailProvider(join(process.cwd(), '.mail')),
  disabled: () => new DisabledEmailProvider(),
};

export function createEmailProvider(config: EmailConfig): EmailProvider {
  const create = Object.hasOwn(ADAPTERS, config.provider) ? ADAPTERS[config.provider] : undefined;
  if (!create) throw new Error(`Unsupported EMAIL_PROVIDER "${String(config.provider)}"`);
  return create(config);
}
