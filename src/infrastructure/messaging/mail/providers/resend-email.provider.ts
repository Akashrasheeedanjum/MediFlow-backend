import { Resend } from 'resend';
import {
  EmailProvider,
  safeCode,
  type EmailSendResult,
  type OutgoingEmail,
} from '../email-provider';

export interface ResendSettings {
  apiKey: string;
  /** `MediFlow <no-reply@mail.example.com>`, on a domain verified in Resend. */
  from: string;
  replyTo?: string;
}

/** The part of the SDK this adapter uses, so tests can pass a fake. */
export type ResendEmails = Pick<Resend['emails'], 'send'>;

export class ResendEmailProvider extends EmailProvider {
  readonly name = 'resend';
  private readonly emails: ResendEmails;

  constructor(
    private readonly settings: ResendSettings,
    emails?: ResendEmails,
  ) {
    super();
    if (!settings.apiKey || !settings.from) {
      throw new Error('The resend email provider needs RESEND_API_KEY and EMAIL_FROM');
    }
    this.emails = emails ?? new Resend(settings.apiKey).emails;
  }

  async send(email: OutgoingEmail): Promise<EmailSendResult> {
    try {
      const { data, error } = await this.emails.send(
        {
          from: this.settings.from,
          to: email.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
          ...(this.settings.replyTo ? { replyTo: this.settings.replyTo } : {}),
          // Also stops mail clients from threading separate one-time links together.
          headers: { 'X-Entity-Ref-ID': email.reference },
          tags: [{ name: 'category', value: email.category }],
        },
        { idempotencyKey: email.reference },
      );
      if (error) {
        const statusCode = error.statusCode ?? undefined;
        const retryable = statusCode === undefined || statusCode === 429 || statusCode >= 500;
        return { status: 'failed', code: safeCode(error.name), retryable, statusCode };
      }
      if (!data?.id) return { status: 'failed', code: 'unexpected_response', retryable: false };
      return { status: 'accepted', providerMessageId: data.id };
    } catch {
      // Network failures and SDK errors. Their messages are not passed on.
      return { status: 'failed', code: 'request_failed', retryable: true };
    }
  }
}
