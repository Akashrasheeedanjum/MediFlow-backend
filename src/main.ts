import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { serializeError } from './core/logging/logging.module';

/**
 * Last resort for errors nothing else caught, including a failed start. Written as one pino-style
 * JSON line, because the application logger may not exist yet. Database messages are omitted,
 * since they can contain connection strings; the process exits so the host restarts it.
 */
function exitOnFatal(message: string, error: unknown): never {
  const err = error instanceof Error ? error : new Error('Non-error thrown');
  const line = { level: 60, time: Date.now(), msg: message, err: serializeError(err) };
  process.stderr.write(`${JSON.stringify(line)}\n`);
  process.exit(1);
}

process.on('uncaughtException', (error) => exitOnFatal('Uncaught exception', error));
process.on('unhandledRejection', (reason) => exitOnFatal('Unhandled promise rejection', reason));

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    bodyParser: false,
    // Reject instead of process.abort(), so that a failed start is logged and exits with code 1.
    abortOnError: false,
  });
  const { port } = configureApp(app);
  await app.listen(port);
}

bootstrap().catch((error: unknown) => exitOnFatal('Startup failed', error));
