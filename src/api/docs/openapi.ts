import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';

export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const options = new DocumentBuilder()
    .setTitle('MediFlow API')
    .setDescription(
      'Cookie-authenticated API. Unsafe methods need the x-csrf-token header; get it from GET /auth/csrf.',
    )
    .setVersion('1')
    .addGlobalParameters({
      name: 'x-csrf-token',
      in: 'header',
      required: false,
      description: 'Required for POST, PUT, PATCH and DELETE.',
      schema: { type: 'string' },
    })
    .build();
  return SwaggerModule.createDocument(app, options, {
    operationIdFactory: (controller, method) =>
      `${controller.replace(/Controller$/, '')}_${method}`,
  });
}
