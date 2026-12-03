import { registerAs, type ConfigType } from '@nestjs/config';
import { readEnv } from '../environment/env';

/** Secrets stay on the server: nothing here is sent to the browser or logged. */
export const emailConfig = registerAs('email', () => {
  const env = readEnv();
  return {
    provider: env.EMAIL_PROVIDER,
    from: env.EMAIL_FROM,
    replyTo: env.EMAIL_REPLY_TO,
    resend: { apiKey: env.RESEND_API_KEY },
  };
});
export type EmailConfig = ConfigType<typeof emailConfig>;
