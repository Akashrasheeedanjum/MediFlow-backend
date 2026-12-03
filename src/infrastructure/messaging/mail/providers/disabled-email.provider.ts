import { EmailProvider, type EmailSendResult } from '../email-provider';

/** Test default: nothing is sent, and the caller is told so. */
export class DisabledEmailProvider extends EmailProvider {
  readonly name = 'disabled';

  send(): Promise<EmailSendResult> {
    return Promise.resolve({ status: 'failed', code: 'email_disabled', retryable: false });
  }
}
