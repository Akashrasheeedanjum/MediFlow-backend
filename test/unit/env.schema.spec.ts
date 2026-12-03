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
