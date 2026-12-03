/** A rendered message, ready for any provider. Sender identity is configured on the adapter. */
export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Our id for this message: correlates logs, and serves as an idempotency key where supported. */
  reference: string;
  /** Short label such as the template name: letters, digits, `_` and `-` only. */
  category: string;
}

/**
 * `accepted` means the provider took the message for sending, not that it reached the inbox.
 * Failures carry only a short provider code, never the provider's message, which may repeat input.
 */
export type EmailSendResult =
  | { status: 'accepted'; providerMessageId: string }
  | { status: 'failed'; code: string; retryable: boolean; statusCode?: number };

/**
 * One adapter per email service. Provider SDKs are imported only by their adapter. To add one,
 * implement this class and register it in `email-provider.factory.ts`.
 */
export abstract class EmailProvider {
  abstract readonly name: string;
  /** Must not throw for provider errors: report them as `failed`. */
  abstract send(email: OutgoingEmail): Promise<EmailSendResult>;
}

/** Keeps only codes that are safe to log. */
export const safeCode = (code: unknown): string =>
  typeof code === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(code) ? code : 'unknown_error';
