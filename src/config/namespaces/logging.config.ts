import { registerAs, type ConfigType } from '@nestjs/config';
import { readEnv } from '../environment/env';

export const loggingConfig = registerAs('logging', () => ({ level: readEnv().LOG_LEVEL }));
export type LoggingConfig = ConfigType<typeof loggingConfig>;
