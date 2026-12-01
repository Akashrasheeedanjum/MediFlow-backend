import { createApiContext, type ApiContext, type Client } from '../utils/api-context';

describe('API contract', () => {
  let api: ApiContext;
  let client: Client;
  beforeAll(async () => {
    api = await createApiContext();
    client = api.client();
    await client.fetchCsrf();
  });
  afterAll(() => api.close());

  it('wraps success in the standard envelope', async () => {
    const reply = await client.get('/health/ready');
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({
      success: true,
      data: { status: 'ok' },
      meta: { requestId: reply.headers['x-request-id'], timestamp: expect.any(String) },
    });
  });

  it('wraps unknown routes in the error envelope', async () => {
    const reply = await client.get('/nope');
    expect(reply.status).toBe(404);
    expect(reply.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });

  it('echoes a safe request id', async () => {
    const reply = await client.send('get', '/health/live', undefined, {
      'x-request-id': 'trace-12345678',
    });
    expect(reply.body.meta.requestId).toBe('trace-12345678');
  });

  it('reports validation errors per field without echoing values', async () => {
    const reply = await client.post('/auth/register', { email: 'bad', password: 'hunter2' });
    expect(reply.status).toBe(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    const fields = (reply.body.error.details as { field: string }[]).map(({ field }) => field);
    expect(fields.sort()).toEqual(['displayName', 'email', 'password']);
    expect(JSON.stringify(reply.body)).not.toContain('hunter2');
  });

  it('rejects unknown body fields', async () => {
    const body = { email: 'a@example.test', password: 'x', isAdmin: true };
    expect((await client.post('/auth/login', body)).status).toBe(400);
  });

  it('rejects operator injection in login', async () => {
    const body = { email: { $ne: null }, password: { $ne: null } };
    expect((await client.post('/auth/login', body)).status).toBe(400);
  });

  it('answers malformed JSON with 400, not 500', async () => {
    const response = await fetch(`${await api.app.getUrl()}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ success: false, error: { code: 'BAD_REQUEST' } });
  });

  it('allows configured origins only', async () => {
    const headers = (origin: string) =>
      client.send('get', '/health/live', undefined, { origin }).then((reply) => reply.headers);
    const good = await headers('http://localhost:3000');
    expect(good['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(good['access-control-allow-credentials']).toBe('true');
    const bad = await headers('http://evil.test');
    expect(bad['access-control-allow-origin']).toBeUndefined();
  });

  it('sets security headers', async () => {
    const { headers } = await client.get('/health/live');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-powered-by']).toBeUndefined();
  });

  it('serves Swagger at /api/docs', async () => {
    const response = await fetch(`${await api.app.getUrl()}/api/docs`);
    expect(response.status).toBe(200);
    const json = await (await fetch(`${await api.app.getUrl()}/api/docs-json`)).json();
    expect(Object.keys((json as { paths: object }).paths)).toContain('/api/v1/auth/login');
  });

  it('declares an access rule on every route', () => {
    const controllers = [...(api.app as any).container.getModules().values()].flatMap((m: any) => [
      ...m.controllers.values(),
    ]);
    const open: string[] = [];
    let routes = 0;
    for (const { metatype } of controllers) {
      for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
        if (name === 'constructor') continue;
        const handler = metatype.prototype[name];
        if (Reflect.getMetadata('path', handler) === undefined) continue;
        routes++;
        if (!Reflect.getMetadata('access-rule', handler)) open.push(`${metatype.name}.${name}`);
      }
    }
    expect(routes).toBeGreaterThan(25);
    expect(open).toEqual([]);
  });
});

describe('rate limiting', () => {
  it('limits auth routes', async () => {
    process.env.AUTH_RATE_LIMIT = '3';
    const api = await createApiContext();
    process.env.AUTH_RATE_LIMIT = '10000';
    const client = api.client();
    await client.fetchCsrf();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const body = { email: 'x@example.test', password: 'wrong' };
      statuses.push((await client.post('/auth/login', body)).status);
    }
    await api.close();
    expect(statuses).toEqual([401, 401, 401, 429]);
  });
});
