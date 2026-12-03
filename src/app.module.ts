import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { HealthController } from './api/health/health.controller';
import { AUTH_RATE_LIMITED, EXPENSIVE_RATE_LIMITED } from './common/decorators/access.decorators';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';
import { AppConfigModule } from './config/config.module';
import { securityConfig, type SecurityConfig } from './config/namespaces/security.config';
import { LoggingModule } from './core/logging/logging.module';
import { DatabaseModule } from './infrastructure/database/connections/database.module';
import { MigrationRunner } from './infrastructure/database/migrations/migration-runner';
import { MailModule } from './infrastructure/messaging/mail/mail.module';
import { AccessControlModule } from './modules/access-control/access-control.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CustomFieldsModule } from './modules/custom-fields/custom-fields.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { StockGuardModule } from './modules/inventory/stock-guard.module';
import { IdentityModule } from './modules/identity/identity.module';
import { OrganizationModule } from './modules/organization/organization.module';
import { PlatformModule } from './modules/platform/platform.module';
import { ProcurementModule } from './modules/procurement/procurement.module';
import { SalesModule } from './modules/sales/sales.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StorageModule } from './infrastructure/storage/storage.module';
import { TenancyModule } from './modules/tenancy/tenancy.module';

/** Per minute, client address and route, for exports and imports. */
const EXPENSIVE_LIMIT = 20;

@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    ThrottlerModule.forRootAsync({
      inject: [securityConfig.KEY],
      useFactory: (config: SecurityConfig) => [
        { name: 'default', ttl: 60_000, limit: Math.max(300, config.authRateLimit) },
        {
          name: 'auth',
          ttl: 60_000,
          limit: config.authRateLimit,
          skipIf: (context) =>
            Reflect.getMetadata(AUTH_RATE_LIMITED, context.getHandler()) !== true,
        },
        {
          name: 'expensive',
          ttl: 60_000,
          limit: Math.max(EXPENSIVE_LIMIT, config.authRateLimit),
          skipIf: (context) =>
            Reflect.getMetadata(EXPENSIVE_RATE_LIMITED, context.getHandler()) !== true,
        },
      ],
    }),
    DatabaseModule,
    MailModule,
    StorageModule,
    AuditModule,
    IdentityModule,
    AccessControlModule,
    CustomFieldsModule,
    OrganizationModule,
    PlatformModule,
    SettingsModule,
    CatalogModule,
    StockGuardModule,
    InventoryModule,
    ProcurementModule,
    SalesModule,
    TenancyModule,
    AuthModule,
  ],
  controllers: [HealthController],
  providers: [
    MigrationRunner,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
  ],
})
export class AppModule {}
