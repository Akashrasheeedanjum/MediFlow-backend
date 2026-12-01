export interface MailMessage {
  to: string;
  template: 'verify-email' | 'reset-password' | 'already-registered' | 'tenant-invitation';
  /** One-time secret for the link. Must never be logged. */
  token?: string;
}

export abstract class Mailer {
  abstract send(message: MailMessage): Promise<void>;
}
