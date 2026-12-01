import { registerAs, type ConfigType } from '@nestjs/config';
import { readEnv } from '../environment/env';

export const appConfig = registerAs('app', () => {
  const env = readEnv();
  return {
    environment: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    apiPrefix: env.API_PREFIX,
    apiVersion: env.API_VERSION,
    trustProxyHops: env.TRUST_PROXY_HOPS,
  };
});
export type AppConfig = ConfigType<typeof appConfig>;
