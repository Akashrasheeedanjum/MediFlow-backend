import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { securityConfig, type SecurityConfig } from '../../../config/namespaces/security.config';

/** Signed double-submit token: an HttpOnly nonce cookie and its HMAC, sent back as a header. */
@Injectable()
export class CsrfService {
  private readonly key: Buffer;

  constructor(@Inject(securityConfig.KEY) config: SecurityConfig) {
    this.key = Buffer.from(hkdfSync('sha256', config.accessSecret, '', 'mediflow-csrf-v1', 32));
  }

  createNonce(): string {
    return randomBytes(32).toString('base64url');
  }

  tokenFor(nonce: string): string {
    return createHmac('sha256', this.key).update(nonce).digest('base64url');
  }

  isValid(nonce: string | undefined, token: unknown): boolean {
    if (!nonce || typeof token !== 'string') return false;
    const expected = Buffer.from(this.tokenFor(nonce));
    const actual = Buffer.from(token);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
}
