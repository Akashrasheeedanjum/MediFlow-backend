import './config/environment/openapi-environment';
import { mkdir, writeFile } from 'node:fs/promises';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createOpenApiDocument } from './api/docs/openapi';
import { AppModule } from './app.module';

async function main(): Promise<void> {
  // Preview mode builds the route graph without instantiating providers.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    preview: true,
    logger: ['error'],
  });
  app.setGlobalPrefix('api/v1');
  const document = createOpenApiDocument(app);
  await mkdir('docs/api', { recursive: true });
  await writeFile('docs/api/openapi.json', `${JSON.stringify(document, null, 2)}\n`);
  process.stdout.write(`Wrote ${Object.keys(document.paths).length} paths\n`);
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Export failed'}\n`);
  process.exitCode = 1;
});
