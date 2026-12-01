const { randomBytes } = require('node:crypto');

// Every test file gets its own database. Values are fixed here so that a developer's .env files
// can never point the tests at a real cluster.
const url = new URL(process.env.TEST_MONGO_BASE);
url.pathname = `/test_${randomBytes(6).toString('hex')}`;

Object.assign(process.env, {
  NODE_ENV: 'test',
  PORT: '4000',
  API_PREFIX: 'api',
  API_VERSION: 'v1',
  MONGODB_URI: url.toString(),
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789-abcdefgh',
  JWT_ACCESS_EXPIRES_IN: '15m',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789-abcdefg',
  JWT_REFRESH_EXPIRES_IN: '7d',
  CORS_ORIGINS: 'http://localhost:3000',
  LOG_LEVEL: 'silent',
  TRUST_PROXY_HOPS: '0',
  AUTH_RATE_LIMIT: '10000',
});
