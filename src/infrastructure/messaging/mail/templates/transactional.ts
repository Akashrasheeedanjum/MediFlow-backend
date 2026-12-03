import type { MailMessage } from '../../../../core/contracts/mailer';
import { renderHtml, renderText, type EmailContent } from './layout';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** "24 hours", "30 minutes", "7 days": rounded, from the expiry stored with the token. */
export function describeExpiry(expiresAt: Date, now: Date): string {
  const ms = Math.max(0, expiresAt.getTime() - now.getTime());
  if (ms >= 48 * HOUR) return plural(Math.round(ms / (24 * HOUR)), 'day');
  if (ms >= 2 * HOUR) return plural(Math.round(ms / HOUR), 'hour');
  return plural(Math.max(1, Math.round(ms / MINUTE)), 'minute');
}

const expiryNote = (message: MailMessage, now: Date): string[] =>
  message.expiresAt
    ? [`For your security, this link expires in ${describeExpiry(message.expiresAt, now)}.`]
    : [];

type Template = (
  link: string,
  message: MailMessage,
  now: Date,
) => EmailContent & { subject: string };

const TEMPLATES: Record<MailMessage['template'], Template> = {
  'verify-email': (url, message, now) => ({
    subject: 'Verify your MediFlow email address',
    preview: 'Confirm your email address to finish setting up your account.',
    heading: 'Confirm your email address',
    paragraphs: [
      'Thanks for creating a MediFlow account. Please confirm that this email address belongs to you.',
      'You may be asked to sign in first.',
    ],
    action: { label: 'Verify email address', url },
    notes: [
      ...expiryNote(message, now),
      'If you did not create a MediFlow account, you can ignore this email.',
    ],
  }),
  'reset-password': (url, message, now) => ({
    subject: 'Set your MediFlow password',
    preview: 'Use this link to choose a new password.',
    heading: 'Choose a new password',
    paragraphs: [
      'We received a request to set a password for the MediFlow account linked to this email address.',
      'Choosing a new password signs you out on every device.',
    ],
    action: { label: 'Set password', url },
    notes: [
      ...expiryNote(message, now),
      'If you did not ask for this, you can ignore this email. Your password stays unchanged.',
    ],
  }),
  'tenant-invitation': (url, message, now) => ({
    subject: "You're invited to join a company on MediFlow",
    preview: 'Accept your invitation to start working in MediFlow.',
    heading: "You've been invited to MediFlow",
    paragraphs: [
      'You have been invited to join a company on MediFlow.',
      'Open the invitation, then sign in or create an account with this same email address to accept it.',
    ],
    action: { label: 'Accept invitation', url },
    notes: [
      ...expiryNote(message, now),
      'If you were not expecting this invitation, you can ignore this email.',
    ],
  }),
  'already-registered': (url) => ({
    subject: 'Your MediFlow account already exists',
    preview: 'Someone tried to register with this email address.',
    heading: 'You already have an account',
    paragraphs: [
      'Someone tried to create a MediFlow account with this email address, but an account already exists.',
      'If it was you, sign in instead. If you forgot your password, use "Forgot password" on the sign-in page.',
    ],
    action: { label: 'Sign in', url },
    notes: ['If this was not you, you can ignore this email. Nothing has changed on your account.'],
  }),
};

/** Raw passwords are never part of a message; the token appears only inside the link. */
export function renderEmail(message: MailMessage, link: string, now: Date): RenderedEmail {
  const { subject, ...content } = TEMPLATES[message.template](link, message, now);
  return { subject, html: renderHtml(content), text: renderText(content) };
}
