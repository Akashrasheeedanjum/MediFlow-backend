import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { EmailProvider, type EmailSendResult, type OutgoingEmail } from '../email-provider';

/** Development only: writes each message to a folder (`.mail/`) so that links can be followed. */
export class FileEmailProvider extends EmailProvider {
  readonly name = 'file';
  private readonly logger = new Logger(FileEmailProvider.name);

  constructor(private readonly folder: string) {
    super();
  }

  async send(email: OutgoingEmail): Promise<EmailSendResult> {
    await mkdir(this.folder, { recursive: true });
    const file = join(this.folder, `${Date.now()}-${email.category}-${email.reference}.json`);
    await writeFile(file, JSON.stringify(email, null, 2));
    this.logger.log(`Development email written to ${file}`);
    return { status: 'accepted', providerMessageId: email.reference };
  }
}
