import { Writable } from 'node:stream';
import { pino } from 'pino';
import {
  buildPinoHttpOptions,
  isHealthProbe,
  serializeError,
} from '../../src/core/logging/logging.module';

const capture = (write: (log: ReturnType<typeof pino>) => void): string => {
  let output = '';
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      output += chunk.toString();
      done();
    },
  });
  const { redact, serializers } = buildPinoHttpOptions('info');
  write(pino({ redact, serializers: serializers }, sink));
  return output;
};

describe('logging', () => {
  it('redacts sensitive fields at several depths', () => {
    const output = capture((log) =>
      log.info({ password: 'S3CRET', body: { token: 'S3CRET' }, a: { b: { uri: 'S3CRET' } } }),
    );
    expect(output).toContain('[REDACTED]');
    expect(output).not.toContain('S3CRET');
  });

  it('never logs headers, cookies or query strings', () => {
    const output = capture((log) =>
      log.info({
        req: {
          id: '1',
          method: 'GET',
          url: '/x?token=S3CRET',
          headers: { cookie: 'S3CRET', authorization: 'S3CRET' },
        },
      }),
    );
    expect(output).toContain('"/x"');
    expect(output).not.toContain('S3CRET');
  });

  it('omits database error messages, which can contain values and credentials', () => {
    const err = Object.assign(new Error('E11000 dup key: { email: "S3CRET" }'), { code: 11000 });
    err.name = 'MongoServerError';
    expect(JSON.stringify(serializeError(err))).not.toContain('S3CRET');
  });

  it('does not log health probes, but logs everything else', () => {
    expect(isHealthProbe({ url: '/api/v1/health/live' })).toBe(true);
    expect(isHealthProbe({ url: '/api/v1/health/ready?x=1' })).toBe(true);
    expect(isHealthProbe({ url: '/api/v1/tenant/health/ready/x' })).toBe(false);
    expect(isHealthProbe({ url: '/api/v1/auth/login' })).toBe(false);
  });

  it('replaces unsafe incoming request ids', () => {
    const { genReqId } = buildPinoHttpOptions('info');
    const res = { setHeader: jest.fn() } as never;
    const make = (id: string) => genReqId({ headers: { 'x-request-id': id } } as never, res);
    expect(make('abcdef-12345')).toBe('abcdef-12345');
    expect(make('bad\nid {}')).toMatch(/^[0-9a-f-]{36}$/);
  });
});
