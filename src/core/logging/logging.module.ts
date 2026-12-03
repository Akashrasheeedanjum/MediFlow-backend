import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { loggingConfig, type LoggingConfig } from '../../config/namespaces/logging.config';

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
const SECRET_KEYS = [
  'password',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'csrfToken',
  'secret',
  'uri',
  'email',
];

export const redactPaths = SECRET_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]);

const stripQuery = (url: string) => url.split('?')[0];

/** Probes run every few seconds. A failing readiness probe is still logged by the error filter. */
const HEALTH_PROBE = /\/health\/(live|ready)$/;
export const isHealthProbe = (req: { url?: string }) =>
  HEALTH_PROBE.test(stripQuery(req.url ?? '') ?? '');

export const buildPinoHttpOptions = (level: string) => ({
  level,
  autoLogging: { ignore: isHealthProbe },
  redact: { paths: redactPaths, censor: '[REDACTED]' },
  genReqId: (req: IncomingMessage, res: ServerResponse) => {
    const incoming = req.headers['x-request-id'];
    const id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-request-id', id);
    return id;
  },
  // Allow-list: headers, cookies, bodies and query strings are never logged.
  serializers: {
    req: (req: { id: string; method: string; url: string }) => ({
      id: req.id,
      method: req.method,
      url: stripQuery(req.url),
    }),
    res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    err: serializeError,
  },
  customLogLevel: (_req: unknown, res: ServerResponse, err?: Error) =>
    err || res.statusCode >= 500
      ? ('error' as const)
      : res.statusCode >= 400
        ? ('warn' as const)
        : ('info' as const),
});

/** Driver messages can contain document values (E11000) or credentials, so they are dropped. */
export function serializeError(err: Error & { code?: unknown }) {
  const isDatabase = /^(Mongo|Mongoose|Validation|Cast|BulkWrite)/.test(err.name);
  return {
    type: err.name,
    code: err.code,
    message: isDatabase ? '[database error message omitted]' : err.message,
    stack: err.stack
      ?.split('\n')
      .filter((line) => /^\s+at /.test(line))
      .join('\n'),
  };
}

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [loggingConfig.KEY],
      useFactory: (config: LoggingConfig) => ({ pinoHttp: buildPinoHttpOptions(config.level) }),
    }),
  ],
})
export class LoggingModule {}
