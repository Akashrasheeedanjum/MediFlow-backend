import Joi from 'joi';

const DURATION = /^[1-9]\d*(s|m|h|d)$/;
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];
/** The database name, before any query string, ends in _dev, _development or _test, or is test. */
const NON_PRODUCTION_DATABASE = /\/(?:[^/?]*[_-](?:dev|development|test)|test)(?:\?|$)/i;

const origins = Joi.string()
  .required()
  .custom((value: string, helpers) => {
    for (const origin of value.split(',').map((entry) => entry.trim())) {
      try {
        const url = new URL(origin);
        const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
        if (!isHttp || url.origin !== origin) return helpers.error('any.invalid');
      } catch {
        return helpers.error('any.invalid');
      }
    }
    return value;
  })
  .when('NODE_ENV', { is: 'production', then: Joi.string().pattern(/^(?!.*http:\/\/)/) });

export const envSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').required(),
  PORT: Joi.number().port().default(4000),
  API_PREFIX: Joi.string()
    .pattern(/^[a-z][a-z0-9-]*$/)
    .default('api'),
  API_VERSION: Joi.string()
    .pattern(/^v[1-9]\d*$/)
    .default('v1'),
  MONGODB_URI: Joi.string()
    .pattern(/^mongodb(\+srv)?:\/\/[^/]+\/[^/?]+/)
    .required()
    .messages({ 'string.pattern.base': 'MONGODB_URI must be a MongoDB URI with a database name' })
    // A copied development or test configuration must not start a production server.
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.string().pattern(NON_PRODUCTION_DATABASE, { invert: true }),
    }),
  JWT_ACCESS_SECRET: Joi.string().min(32).required(),
  JWT_ACCESS_EXPIRES_IN: Joi.string().pattern(DURATION).default('15m'),
  JWT_REFRESH_SECRET: Joi.string().min(32).invalid(Joi.ref('JWT_ACCESS_SECRET')).required(),
  JWT_REFRESH_EXPIRES_IN: Joi.string().pattern(DURATION).default('7d'),
  CORS_ORIGINS: origins,
  LOG_LEVEL: Joi.string()
    .valid(...LOG_LEVELS)
    .default('info'),
  // Production must state it: behind a proxy, 0 makes every client share one IP and rate limit.
  TRUST_PROXY_HOPS: Joi.number()
    .integer()
    .min(0)
    .max(10)
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.required(),
      otherwise: Joi.optional().default(0),
    }),
  AUTH_RATE_LIMIT: Joi.number().integer().min(1).default(10),
});

export interface Env {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  API_PREFIX: string;
  API_VERSION: string;
  MONGODB_URI: string;
  JWT_ACCESS_SECRET: string;
  JWT_ACCESS_EXPIRES_IN: string;
  JWT_REFRESH_SECRET: string;
  JWT_REFRESH_EXPIRES_IN: string;
  CORS_ORIGINS: string;
  LOG_LEVEL: string;
  TRUST_PROXY_HOPS: number;
  AUTH_RATE_LIMIT: number;
}

/** Throws with variable names only: rejected values may be secrets and must not be printed. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.validate(raw, { abortEarly: false, stripUnknown: true });
  if (result.error) {
    const names = [...new Set(result.error.details.map((d) => `${d.path.join('.')} (${d.type})`))];
    throw new Error(`Invalid environment configuration: ${names.join(', ')}`);
  }
  return result.value as Env;
}
