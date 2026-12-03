import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { createOpenApiDocument } from './api/docs/openapi';
import { apiBasePath } from './api/versioning/api-path';
import { createValidationPipe } from './common/pipes/validation.pipe';
import { appConfig, type AppConfig } from './config/namespaces/app.config';
import { securityConfig, type SecurityConfig } from './config/namespaces/security.config';

/** Shared by main.ts and the E2E tests, so tests exercise the real HTTP setup. */
export function configureApp(app: NestExpressApplication): AppConfig {
  const config = app.get<AppConfig>(appConfig.KEY);
  const security = app.get<SecurityConfig>(securityConfig.KEY);

  app.useLogger(app.get(Logger));
  app.set('trust proxy', config.trustProxyHops);
  app.use(helmet());
  // Responses hold pharmacy and customer data: browsers and shared caches must not keep them.
  // Routes that send files may set their own value.
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '100kb' });
  app.enableCors({
    origin: security.corsOrigins,
    credentials: true,
    allowedHeaders: ['content-type', 'x-csrf-token', 'x-expected-tenant', 'x-request-id'],
    exposedHeaders: ['x-request-id'],
  });
  app.setGlobalPrefix(apiBasePath(config));
  app.useGlobalPipes(createValidationPipe());
  app.enableShutdownHooks();

  if (!config.isProduction) {
    SwaggerModule.setup(`${config.apiPrefix}/docs`, app, () => createOpenApiDocument(app));
  }
  return config;
}
