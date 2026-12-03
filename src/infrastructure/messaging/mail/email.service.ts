import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Mailer, type MailMessage } from '../../../core/contracts/mailer';
import { EmailProvider, type EmailSendResult } from './email-provider';
import { linkFor } from './mail-link';
import { renderEmail } from './templates/transactional';

/** Safe to show or log: no provider message, recipient or token. */
export class EmailDeliveryError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super('The email could not be sent');
    this.name = 'EmailDeliveryError';
  }
}

/**
 * The `Mailer` business code uses: renders the template and passes it to whichever provider is
 * configured. Logs carry a reference, the template and the provider's id or error code only.
 */
export class EmailService extends Mailer {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private readonly provider: EmailProvider,
    private readonly appUrl: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    const reference = randomUUID();
    const rendered = renderEmail(message, linkFor(this.appUrl, message), this.now());
    let result: EmailSendResult;
    try {
      result = await this.provider.send({
        to: message.to,
        ...rendered,
        reference,
        category: message.template,
      });
    } catch {
      result = { status: 'failed', code: 'provider_error', retryable: false };
    }

    const what = `Email ${reference} (${message.template}) via ${this.provider.name}`;
    if (result.status === 'accepted') {
      // Accepted for sending. Delivery itself is reported later by the provider, not here.
      this.logger.log(`${what} accepted as ${result.providerMessageId}`);
      return;
    }
    const status = result.statusCode ? `, HTTP ${result.statusCode}` : '';
    const retry = result.retryable ? ', retryable' : '';
    this.logger.error(`${what} was not accepted: ${result.code}${status}${retry}`);
    throw new EmailDeliveryError(result.code, result.retryable);
  }
}
