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

  it('rejects plain http origins in production', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production' })).toThrow('CORS_ORIGINS');
    const https = { ...valid, NODE_ENV: 'production', CORS_ORIGINS: 'https://app.example.com' };
    expect(validateEnv(https).NODE_ENV).toBe('production');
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
