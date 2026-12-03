import { durationToMs } from '../../src/config/environment/duration';
import { validateEnv } from '../../src/config/validation/env.schema';

const valid = {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://localhost:27017/mediflow',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  CORS_ORIGINS: 'http://localhost:3000',
};

describe('validateEnv', () => {
  it('applies defaults', () => {
    expect(validateEnv(valid)).toMatchObject({ PORT: 4000, API_PREFIX: 'api', API_VERSION: 'v1' });
  });

  it.each(Object.keys(valid))('requires %s', (key) => {
    expect(() => validateEnv({ ...valid, [key]: undefined })).toThrow(key);
  });

  it.each([
    ['JWT_ACCESS_SECRET', 'short'],
    ['JWT_REFRESH_SECRET', valid.JWT_ACCESS_SECRET],
    ['MONGODB_URI', 'postgres://localhost/x'],
    ['MONGODB_URI', 'mongodb://localhost:27017'],
    ['CORS_ORIGINS', '*'],
    ['CORS_ORIGINS', 'http://localhost:3000/'],
    ['JWT_ACCESS_EXPIRES_IN', '15'],
    ['PORT', '99999'],
    ['API_VERSION', '1'],
  ])('rejects %s=%s', (key, value) => {
    expect(() => validateEnv({ ...valid, [key]: value })).toThrow(key);
  });

  const production = {
    ...valid,
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://app.example.com',
    TRUST_PROXY_HOPS: '1',
    EMAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 're_test_0123456789',
    EMAIL_FROM: 'MediFlow <no-reply@mail.example.com>',
  };

  it('rejects plain http origins in production', () => {
    expect(() => validateEnv({ ...production, CORS_ORIGINS: valid.CORS_ORIGINS })).toThrow(
      'CORS_ORIGINS',
    );
    expect(validateEnv(production).NODE_ENV).toBe('production');
  });

  it('requires TRUST_PROXY_HOPS in production only', () => {
    expect(() => validateEnv({ ...production, TRUST_PROXY_HOPS: undefined })).toThrow(
      'TRUST_PROXY_HOPS',
    );
    expect(validateEnv({ ...production, TRUST_PROXY_HOPS: '0' }).TRUST_PROXY_HOPS).toBe(0);
    expect(validateEnv(valid).TRUST_PROXY_HOPS).toBe(0);
  });

  it.each([
    'mongodb+srv://user:pass@cluster.example.net/mediflow_dev?retryWrites=true',
    'mongodb://localhost:27017/mediflow-test',
    'mongodb://localhost:27017/mediflow_development',
    'mongodb://localhost:27017/test',
  ])('rejects a development or test database in production: %s', (uri) => {
    expect(() => validateEnv({ ...production, MONGODB_URI: uri })).toThrow('MONGODB_URI');
    expect(validateEnv({ ...valid, MONGODB_URI: uri }).MONGODB_URI).toBe(uri);
  });

  it.each([
    'mongodb+srv://user:pass@cluster-dev.example.net/mediflow?retryWrites=true',
    'mongodb://localhost:27017/mediflow_prod',
  ])('accepts a production database: %s', (uri) => {
    expect(validateEnv({ ...production, MONGODB_URI: uri }).MONGODB_URI).toBe(uri);
  });

  describe('email', () => {
    it('defaults to files in development and to nothing in test', () => {
      expect(validateEnv({ ...valid, NODE_ENV: 'development' }).EMAIL_PROVIDER).toBe('file');
      expect(validateEnv(valid).EMAIL_PROVIDER).toBe('disabled');
    });

    it.each(['EMAIL_PROVIDER', 'RESEND_API_KEY', 'EMAIL_FROM'])(
      'requires %s in production',
      (key) => {
        expect(() => validateEnv({ ...production, [key]: undefined })).toThrow(key);
      },
    );

    it.each(['file', 'disabled'])('refuses EMAIL_PROVIDER=%s in production', (provider) => {
      expect(() => validateEnv({ ...production, EMAIL_PROVIDER: provider })).toThrow(
        'EMAIL_PROVIDER',
      );
    });

    it('treats empty values as unset', () => {
      const blank = { EMAIL_PROVIDER: '', RESEND_API_KEY: '', EMAIL_FROM: '', EMAIL_REPLY_TO: '' };
      expect(validateEnv({ ...valid, ...blank }).EMAIL_PROVIDER).toBe('disabled');
      expect(() => validateEnv({ ...production, ...blank })).toThrow('EMAIL_PROVIDER');
    });

    it('refuses an unsupported provider', () => {
      expect(() => validateEnv({ ...valid, EMAIL_PROVIDER: 'brevo' })).toThrow('EMAIL_PROVIDER');
    });

    it('requires the Resend settings whenever Resend is chosen', () => {
      expect(() => validateEnv({ ...valid, EMAIL_PROVIDER: 'resend' })).toThrow(
        /RESEND_API_KEY.*EMAIL_FROM/,
      );
    });

    it.each([
      ['RESEND_API_KEY', 'not-a-resend-key'],
      ['EMAIL_FROM', 'MediFlow'],
      ['EMAIL_FROM', 'MediFlow <not an address>'],
      ['EMAIL_REPLY_TO', 'support'],
    ])('rejects %s=%s', (key, value) => {
      expect(() => validateEnv({ ...production, [key]: value })).toThrow(key);
    });

    it('accepts a bare sender address and a reply-to address', () => {
      const env = validateEnv({
        ...production,
        EMAIL_FROM: 'no-reply@mail.example.com',
        EMAIL_REPLY_TO: 'support@example.com',
      });
      expect(env).toMatchObject({
        EMAIL_PROVIDER: 'resend',
        EMAIL_REPLY_TO: 'support@example.com',
      });
    });

    it('does not print the API key', () => {
      expect(() => validateEnv({ ...production, RESEND_API_KEY: 'sk_secret_value' })).toThrow(
        expect.objectContaining({ message: expect.not.stringContaining('sk_secret_value') }),
      );
    });
  });

  it('does not print rejected values', () => {
    expect.assertions(1);
    try {
      validateEnv({ ...valid, JWT_ACCESS_SECRET: 'hunter2' });
    } catch (error) {
      expect((error as Error).message).not.toContain('hunter2');
    }
  });
});

describe('durationToMs', () => {
  it.each([
    ['30s', 30_000],
    ['15m', 900_000],
    ['2h', 7_200_000],
    ['7d', 604_800_000],
  ])('%s', (value, ms) => expect(durationToMs(value)).toBe(ms));
});
