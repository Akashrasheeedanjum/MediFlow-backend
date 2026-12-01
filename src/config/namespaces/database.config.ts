import { registerAs, type ConfigType } from '@nestjs/config';
import { readEnv } from '../environment/env';

export const databaseConfig = registerAs('database', () => ({ uri: readEnv().MONGODB_URI }));
export type DatabaseConfig = ConfigType<typeof databaseConfig>;
