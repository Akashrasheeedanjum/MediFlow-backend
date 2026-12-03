export interface MailMessage {
  to: string;
  template: 'verify-email' | 'reset-password' | 'already-registered' | 'tenant-invitation';
  /** One-time secret for the link. Must never be logged. */
  token?: string;
  /** When the token stops working, as stored. Only used to tell the reader. */
  expiresAt?: Date;
}

/**
 * What business code depends on. It never sees an email provider: the implementation renders the
 * template and hands the result to the configured provider adapter.
 */
export abstract class Mailer {
  /** Resolves once the provider has accepted the message, which does not mean it was delivered. */
  abstract send(message: MailMessage): Promise<void>;
}
