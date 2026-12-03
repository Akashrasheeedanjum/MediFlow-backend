import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envFilePaths } from './environment/env';
import { appConfig } from './namespaces/app.config';
import { databaseConfig } from './namespaces/database.config';
import { emailConfig } from './namespaces/email.config';
import { loggingConfig } from './namespaces/logging.config';
import { securityConfig } from './namespaces/security.config';
import { validateEnv } from './validation/env.schema';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: envFilePaths(),
      validate: validateEnv as unknown as (raw: Record<string, unknown>) => Record<string, unknown>,
      load: [appConfig, databaseConfig, emailConfig, loggingConfig, securityConfig],
    }),
  ],
})
export class AppConfigModule {}
