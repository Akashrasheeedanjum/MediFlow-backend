import { Logger } from '@nestjs/common';
import type { EmailConfig } from '../../src/config/namespaces/email.config';
import type { MailMessage } from '../../src/core/contracts/mailer';
import {
  EmailProvider,
  type EmailSendResult,
  type OutgoingEmail,
} from '../../src/infrastructure/messaging/mail/email-provider';
import { createEmailProvider } from '../../src/infrastructure/messaging/mail/email-provider.factory';
import {
  EmailDeliveryError,
  EmailService,
} from '../../src/infrastructure/messaging/mail/email.service';
import { DisabledEmailProvider } from '../../src/infrastructure/messaging/mail/providers/disabled-email.provider';
import {
  ResendEmailProvider,
  type ResendEmails,
} from '../../src/infrastructure/messaging/mail/providers/resend-email.provider';
import { describeExpiry } from '../../src/infrastructure/messaging/mail/templates/transactional';

const TOKEN = 'secret-token_value';
const APP = 'https://app.example.com';
const NOW = new Date('2026-01-01T00:00:00Z');
const settings = { apiKey: 're_test_0123456789', from: 'MediFlow <no-reply@mail.example.com>' };

const email: OutgoingEmail = {
  to: 'person@example.com',
  subject: 'Subject',
  html: '<p>Hi</p>',
  text: 'Hi',
  reference: 'ref-1',
  category: 'verify-email',
};

function fakeResend(reply: unknown): { emails: ResendEmails; send: jest.Mock } {
  const send = jest.fn(() =>
    reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply),
  );
  return { emails: { send } as unknown as ResendEmails, send };
}

class FakeProvider extends EmailProvider {
  readonly name = 'fake';
  readonly sent: OutgoingEmail[] = [];
  constructor(private readonly result: EmailSendResult | Error) {
    super();
  }
  send(message: OutgoingEmail): Promise<EmailSendResult> {
    this.sent.push(message);
    return this.result instanceof Error
      ? Promise.reject(this.result)
      : Promise.resolve(this.result);
  }
}

describe('ResendEmailProvider', () => {
  it('sends the rendered message from the configured sender', async () => {
    const { emails, send } = fakeResend({ data: { id: 'msg_1' }, error: null, headers: null });
    const provider = new ResendEmailProvider(
      { ...settings, replyTo: 'support@example.com' },
      emails,
    );

    await expect(provider.send(email)).resolves.toEqual({
      status: 'accepted',
      providerMessageId: 'msg_1',
    });
    expect(send).toHaveBeenCalledWith(
      {
        from: settings.from,
        to: 'person@example.com',
        subject: 'Subject',
        html: '<p>Hi</p>',
        text: 'Hi',
        replyTo: 'support@example.com',
        headers: { 'X-Entity-Ref-ID': 'ref-1' },
        tags: [{ name: 'category', value: 'verify-email' }],
      },
      { idempotencyKey: 'ref-1' },
    );
  });

  it('leaves reply-to out when none is configured', async () => {
    const { emails, send } = fakeResend({ data: { id: 'msg_1' }, error: null, headers: null });
    await new ResendEmailProvider(settings, emails).send(email);
    expect(send.mock.calls[0][0]).not.toHaveProperty('replyTo');
  });

  it.each([
    [{ name: 'validation_error', statusCode: 422 }, false],
    [{ name: 'rate_limit_exceeded', statusCode: 429 }, true],
    [{ name: 'internal_server_error', statusCode: 500 }, true],
  ])('reports %o without the provider message', async (error, retryable) => {
    const { emails } = fakeResend({
      data: null,
      error: { ...error, message: `bad address ${email.to}` },
      headers: null,
    });
    const result = await new ResendEmailProvider(settings, emails).send(email);
    expect(result).toEqual({
      status: 'failed',
      code: error.name,
      statusCode: error.statusCode,
      retryable,
    });
    expect(JSON.stringify(result)).not.toContain(email.to);
  });

  it('turns a thrown SDK or network error into a failure', async () => {
    const { emails } = fakeResend(new Error(`connect failed ${settings.apiKey}`));
    const result = await new ResendEmailProvider(settings, emails).send(email);
    expect(result).toEqual({ status: 'failed', code: 'request_failed', retryable: true });
  });

  it('refuses to start without an API key or sender', () => {
    expect(() => new ResendEmailProvider({ ...settings, apiKey: '' })).toThrow('RESEND_API_KEY');
    expect(() => new ResendEmailProvider({ ...settings, from: '' })).toThrow('EMAIL_FROM');
  });
});

describe('createEmailProvider', () => {
  const config = (provider: string): EmailConfig =>
    ({
      provider,
      from: settings.from,
      replyTo: undefined,
      resend: { apiKey: settings.apiKey },
    }) as EmailConfig;

  it('builds the adapter named by EMAIL_PROVIDER', () => {
    expect(createEmailProvider(config('resend'))).toBeInstanceOf(ResendEmailProvider);
    expect(createEmailProvider(config('disabled'))).toBeInstanceOf(DisabledEmailProvider);
  });

  it.each(['brevo', 'toString', ''])('fails clearly for "%s"', (name) => {
    expect(() => createEmailProvider(config(name))).toThrow('Unsupported EMAIL_PROVIDER');
  });
});

describe('EmailService', () => {
  const message: MailMessage = {
    to: 'person@example.com',
    template: 'reset-password',
    token: TOKEN,
    expiresAt: new Date(NOW.getTime() + 30 * 60_000),
  };
  let logs: string[];

  beforeEach(() => {
    logs = [];
    const record = (text: unknown) => void logs.push(String(text));
    jest.spyOn(Logger.prototype, 'log').mockImplementation(record);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(record);
  });
  afterEach(() => jest.restoreAllMocks());

  it('renders the template and sends it through the configured provider', async () => {
    const provider = new FakeProvider({ status: 'accepted', providerMessageId: 'msg_1' });
    await new EmailService(provider, APP, () => NOW).send(message);

    const [sent] = provider.sent;
    const link = `${APP}/reset-password?token=${TOKEN}`;
    expect(sent).toMatchObject({
      to: message.to,
      subject: 'Set your MediFlow password',
      category: 'reset-password',
    });
    expect(sent!.text).toContain(link);
    expect(sent!.text).toContain('expires in 30 minutes');
    expect(sent!.html).toContain(`href="${link}"`);
    expect(sent!.html).toContain('MediFlow');
    expect(logs.join('\n')).toContain('accepted as msg_1');
  });

  it.each(['verify-email', 'tenant-invitation', 'already-registered'] as const)(
    'renders %s with a link and a plain-text part',
    async (template) => {
      const provider = new FakeProvider({ status: 'accepted', providerMessageId: 'msg_1' });
      await new EmailService(provider, APP, () => NOW).send({ ...message, template });
      expect(provider.sent[0]!.subject).toMatch(/MediFlow/);
      expect(provider.sent[0]!.text).toContain(APP);
      expect(provider.sent[0]!.html).toContain('<!DOCTYPE html>');
    },
  );

  it.each([
    { status: 'failed', code: 'validation_error', retryable: false, statusCode: 422 } as const,
    new Error(`boom ${TOKEN}`),
  ])('throws a safe error when the provider fails: %o', async (outcome) => {
    const service = new EmailService(new FakeProvider(outcome), APP, () => NOW);
    const error = await service.send(message).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailDeliveryError);
    expect((error as Error).message).toBe('The email could not be sent');
    expect(logs.join('\n')).toMatch(/reset-password.*not accepted/);
  });

  it('never logs the token or the recipient', async () => {
    await new EmailService(
      new FakeProvider({ status: 'accepted', providerMessageId: 'm' }),
      APP,
      () => NOW,
    ).send(message);
    await new EmailService(new DisabledEmailProvider(), APP).send(message).catch(() => undefined);
    const all = logs.join('\n');
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain(message.to);
  });

  it('escapes HTML in links', async () => {
    const provider = new FakeProvider({ status: 'accepted', providerMessageId: 'm' });
    await new EmailService(provider, 'https://app.example.com/"><script>', () => NOW).send(message);
    expect(provider.sent[0]!.html).not.toContain('"><script>');
  });
});

describe('describeExpiry', () => {
  it.each([
    [30 * 60_000, '30 minutes'],
    [24 * 3_600_000, '24 hours'],
    [7 * 86_400_000, '7 days'],
    [0, '1 minute'],
  ])('%d ms is "%s"', (ms, text) => {
    expect(describeExpiry(new Date(NOW.getTime() + ms), NOW)).toBe(text);
  });
});
