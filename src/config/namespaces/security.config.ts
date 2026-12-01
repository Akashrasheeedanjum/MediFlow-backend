import { registerAs, type ConfigType } from '@nestjs/config';
import { durationToMs } from '../environment/duration';
import { readEnv } from '../environment/env';

export const securityConfig = registerAs('security', () => {
  const env = readEnv();
  return {
    accessSecret: env.JWT_ACCESS_SECRET,
    accessTtlMs: durationToMs(env.JWT_ACCESS_EXPIRES_IN),
    refreshSecret: env.JWT_REFRESH_SECRET,
    refreshTtlMs: durationToMs(env.JWT_REFRESH_EXPIRES_IN),
    corsOrigins: env.CORS_ORIGINS.split(',').map((origin) => origin.trim()),
    authRateLimit: env.AUTH_RATE_LIMIT,
  };
});
export type SecurityConfig = ConfigType<typeof securityConfig>;
