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

/** Adapters in src/infrastructure/messaging/mail. file and disabled are refused in production. */
export const EMAIL_PROVIDERS = ['resend', 'file', 'disabled'] as const;
export type EmailProviderName = (typeof EMAIL_PROVIDERS)[number];

const address = Joi.string().email({ tlds: { allow: false } });
/** `no-reply@mail.example.com` or `MediFlow <no-reply@mail.example.com>`. */
const sender = Joi.string()
  .empty('')
  .custom((value: string, helpers) => {
    const match = /^(?:[^<>]*<([^<>\s]+)>|([^<>\s]+))$/.exec(value.trim());
    const email = match?.[1] ?? match?.[2];
    return email && !address.validate(email).error ? value : helpers.error('any.invalid');
  });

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
  // Production must name a real provider. Elsewhere development writes files and test sends nothing.
  // Empty values, as in a copied .env.example, count as unset.
  EMAIL_PROVIDER: Joi.string()
    .empty('')
    .valid(...EMAIL_PROVIDERS)
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.required().invalid('file', 'disabled'),
      otherwise: Joi.when('NODE_ENV', {
        is: 'development',
        then: Joi.optional().default('file'),
        otherwise: Joi.optional().default('disabled'),
      }),
    }),
  RESEND_API_KEY: Joi.string()
    .empty('')
    .pattern(/^re_\S{8,}$/)
    .when('EMAIL_PROVIDER', { is: 'resend', then: Joi.required(), otherwise: Joi.optional() }),
  EMAIL_FROM: sender.when('EMAIL_PROVIDER', {
    is: 'resend',
    then: Joi.required(),
    otherwise: Joi.optional(),
  }),
  EMAIL_REPLY_TO: address.empty(''),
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
  EMAIL_PROVIDER: EmailProviderName;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_REPLY_TO?: string;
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
