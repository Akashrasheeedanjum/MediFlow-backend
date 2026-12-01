// Import before AppModule. Exporting the contract needs valid configuration but no real secrets,
// so a build server without any can run it. Nothing connects anywhere in preview mode.
Object.assign(process.env, {
  NODE_ENV: 'test',
  API_PREFIX: 'api',
  API_VERSION: 'v1',
  MONGODB_URI: 'mongodb://localhost:27017/openapi',
  JWT_ACCESS_SECRET: 'openapi-export-placeholder-access-0000',
  JWT_ACCESS_EXPIRES_IN: '15m',
  JWT_REFRESH_SECRET: 'openapi-export-placeholder-refresh-000',
  JWT_REFRESH_EXPIRES_IN: '7d',
  CORS_ORIGINS: 'http://localhost:3000',
});
