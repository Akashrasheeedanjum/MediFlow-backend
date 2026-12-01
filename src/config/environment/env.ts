import { validateEnv, type Env } from '../validation/env.schema';

/** Values after Joi validation and defaults. Call only after ConfigModule has loaded .env files. */
export const readEnv = (): Env => validateEnv(process.env);

export const envFilePaths = (): string[] => {
  const name = process.env.NODE_ENV ?? 'development';
  // Production reads the real environment only.
  return name === 'production' ? [] : [`.env.${name}.local`, `.env.${name}`, '.env'];
};
