import type { MailMessage } from '../../../core/contracts/mailer';

const PATHS: Record<MailMessage['template'], string> = {
  'verify-email': '/verify-email',
  'reset-password': '/reset-password',
  'tenant-invitation': '/invitations/accept',
  'already-registered': '/login',
};

/** For every mail adapter: where the message leads in the web application. */
export function linkFor(appUrl: string, { template, token }: MailMessage): string {
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${appUrl}${PATHS[template]}${query}`;
}
