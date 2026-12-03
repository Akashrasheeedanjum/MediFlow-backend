import { createHmac } from 'node:crypto';
import { createApiContext, PASSWORD, type ApiContext } from '../utils/api-context';

describe('authentication', () => {
  let api: ApiContext;
  beforeAll(async () => {
    api = await createApiContext();
  });
  afterAll(() => api.close());

  const users = () => api.connection.collection('users');
  const sessions = () => api.connection.collection('refresh_sessions');

  describe('registration and login', () => {
    it('stores an Argon2id hash and no plain password', async () => {
      await api.user('hash@example.test');
      const user = await users().findOne({ email: 'hash@example.test' });
      expect(user!.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(JSON.stringify(user)).not.toContain(PASSWORD);
    });

    it('answers the same for a taken email and keeps the original password', async () => {
      await api.user('taken@example.test');
      const client = api.client();
      await client.fetchCsrf();
      const register = (email: string) =>
        client.post('/auth/register', { email, password: 'another password', displayName: 'X' });
      const [fresh, taken] = [
        await register('new@example.test'),
        await register('taken@example.test'),
      ];
      expect([taken.status, taken.body.data]).toEqual([fresh.status, fresh.body.data]);
      expect((await client.login('taken@example.test')).status).toBe(200);
    });

    it('gives the same answer for a wrong password and an unknown email', async () => {
      await api.user('wrong@example.test');
      const client = api.client();
      const wrong = await client.login('wrong@example.test', 'not the password');
      const unknown = await client.login('nobody@example.test', 'not the password');
      expect(wrong.status).toBe(401);
      expect([unknown.status, unknown.body.error]).toEqual([wrong.status, wrong.body.error]);
    });

    it('sets HttpOnly cookies and returns no tokens in the body', async () => {
      await api.user('cookie@example.test');
      const reply = await api.client().login('cookie@example.test');
      const cookies = reply.headers['set-cookie'] as string[];
      for (const line of cookies) {
        expect(line).toContain('HttpOnly');
        expect(line).toContain('SameSite=Lax');
      }
      expect(cookies.find((c) => c.startsWith('mf_refresh='))).toContain('Path=/api/v1/auth');
      expect(JSON.stringify(reply.body)).not.toMatch(/eyJ|argon2|passwordHash/);
    });

    it('refuses disabled users and cuts off their running sessions', async () => {
      const client = await api.user('disabled@example.test');
      await users().updateOne({ email: 'disabled@example.test' }, { $set: { status: 'disabled' } });
      expect((await client.get('/auth/me')).status).toBe(401);
      expect((await client.post('/auth/refresh')).status).toBe(401);
      expect((await api.client().login('disabled@example.test')).status).toBe(401);
    });
  });

  describe('access tokens', () => {
    const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

    it('rejects missing, garbage and alg=none tokens', async () => {
      const client = await api.user('tokens@example.test');
      const [, payload] = client.cookies.get('mf_access')!.split('.');
      for (const token of ['', 'garbage', `${b64({ alg: 'none', typ: 'JWT' })}.${payload}.`]) {
        const attacker = client.clone();
        attacker.cookies.set('mf_access', token);
        expect((await attacker.get('/auth/me')).status).toBe(401);
      }
    });

    it('rejects a token signed with another key', async () => {
      const client = await api.user('forged@example.test');
      const [header, payload] = client.cookies.get('mf_access')!.split('.');
      const signature = createHmac('sha256', 'x')
        .update(`${header}.${payload}`)
        .digest('base64url');
      client.cookies.set('mf_access', `${header}.${payload}.${signature}`);
      expect((await client.get('/auth/me')).status).toBe(401);
    });

    it('does not accept a refresh token as an access token, or the reverse', async () => {
      const client = await api.user('swap@example.test');
      const attacker = client.clone();
      attacker.cookies.set('mf_access', client.cookies.get('mf_refresh')!);
      attacker.cookies.set('mf_refresh', client.cookies.get('mf_access')!);
      expect((await attacker.get('/auth/me')).status).toBe(401);
      expect((await attacker.post('/auth/refresh')).status).toBe(401);
    });
  });

  describe('refresh rotation', () => {
    it('stores only a hash of the refresh token', async () => {
      const client = await api.user('rhash@example.test');
      const token = client.cookies.get('mf_refresh')!;
      const all = JSON.stringify(await sessions().find().toArray());
      expect(all).not.toContain(token);
      expect(all).toMatch(/"tokenHash":"[a-f0-9]{64}"/);
    });

    it('issues a new token and keeps the session usable', async () => {
      const client = await api.user('rotate@example.test');
      const before = client.cookies.get('mf_refresh');
      expect((await client.post('/auth/refresh')).status).toBe(200);
      expect(client.cookies.get('mf_refresh')).not.toBe(before);
      expect((await client.get('/auth/me')).status).toBe(200);
    });

    it('revokes the whole session when a used token comes back', async () => {
      const client = await api.user('reuse@example.test');
      const thief = client.clone();
      await client.post('/auth/refresh');
      expect((await thief.post('/auth/refresh')).status).toBe(401);
      expect((await client.post('/auth/refresh')).status).toBe(401);
      const audit = api.connection.collection('audit_logs');
      expect(await audit.countDocuments({ action: 'auth.refresh.reuse-detected' })).toBe(1);
    });

    it('lets at most one of several concurrent uses succeed', async () => {
      const client = await api.user('race@example.test');
      const tabs = Array.from({ length: 5 }, () => client.clone());
      const replies = await Promise.all(tabs.map((tab) => tab.post('/auth/refresh')));
      expect(replies.filter(({ status }) => status === 200).length).toBeLessThanOrEqual(1);
    });

    it('rejects expired sessions', async () => {
      const client = await api.user('expired@example.test');
      const user = await users().findOne({ email: 'expired@example.test' });
      const past = { $set: { expiresAt: new Date(Date.now() - 1_000) } };
      await sessions().updateMany({ userId: user!._id }, past);
      expect((await client.post('/auth/refresh')).status).toBe(401);
      expect((await client.get('/auth/me')).status).toBe(401);
    });
  });

  describe('sessions', () => {
    it('logout revokes on the server, so copied cookies stop working', async () => {
      const client = await api.user('logout@example.test');
      const copy = client.clone();
      expect((await client.post('/auth/logout')).status).toBe(200);
      expect(client.cookies.has('mf_access')).toBe(false);
      expect((await copy.get('/auth/me')).status).toBe(401);
      expect((await copy.post('/auth/refresh')).status).toBe(401);
    });

    it('lists and revokes one other session', async () => {
      const first = await api.user('multi@example.test');
      const second = api.client();
      await second.login('multi@example.test');
      const list = (await first.get<{ id: string; current: boolean }[]>('/auth/sessions')).body
        .data;
      expect(list).toHaveLength(2);
      const other = list.find(({ current }) => !current)!;
      expect((await first.delete(`/auth/sessions/${other.id}`)).status).toBe(200);
      expect((await second.get('/auth/me')).status).toBe(401);
      expect((await first.get('/auth/me')).status).toBe(200);
    });

    it('cannot revoke another user’s session', async () => {
      const victim = await api.user('victim@example.test');
      const attacker = await api.user('attacker@example.test');
      const [session] = (await victim.get<{ id: string }[]>('/auth/sessions')).body.data;
      expect((await attacker.delete(`/auth/sessions/${session!.id}`)).status).toBe(404);
      expect((await victim.get('/auth/me')).status).toBe(200);
    });

    it('revokes all sessions', async () => {
      const first = await api.user('all@example.test');
      const second = api.client();
      await second.login('all@example.test');
      await first.delete('/auth/sessions');
      expect((await second.get('/auth/me')).status).toBe(401);
    });
  });

  describe('CSRF', () => {
    it.each<[string, Record<string, string>]>([
      ['missing token', { 'x-csrf-token': '' }],
      ['wrong token', { 'x-csrf-token': 'x'.repeat(43) }],
      ['foreign origin with a valid token', { origin: 'http://evil.test' }],
      ['null origin', { origin: 'null' }],
    ])('rejects: %s', async (_name, headers) => {
      const client = api.client();
      await client.fetchCsrf();
      const body = { email: 'x@example.test', password: 'x' };
      const reply = await client.send('post', '/auth/login', body, headers);
      expect([reply.status, reply.body.error.code]).toEqual([403, 'CSRF_FAILED']);
    });

    it('rejects a token that belongs to another nonce', async () => {
      const [client, other] = [api.client(), api.client()];
      await client.fetchCsrf();
      await other.fetchCsrf();
      client.cookies.set('mf_csrf', other.cookies.get('mf_csrf')!);
      const body = { email: 'x@example.test', password: 'x' };
      expect((await client.post('/auth/login', body)).status).toBe(403);
    });
  });

  describe('email verification and password reset', () => {
    it('verifies once and only for the right user', async () => {
      const client = await api.user('verify@example.test', false);
      const other = await api.user('other@example.test', false);
      const token = api.outbox.tokenFor('verify@example.test', 'verify-email');
      expect((await other.post('/auth/email/verify', { token })).status).toBe(400);
      expect((await client.post('/auth/email/verify', { token })).status).toBe(200);
      expect((await client.post('/auth/email/verify', { token })).status).toBe(400);
    });

    it('stores verification and reset tokens hashed', async () => {
      await api.user('stored@example.test', false);
      const token = api.outbox.tokenFor('stored@example.test', 'verify-email');
      const user = await users().findOne({ email: 'stored@example.test' });
      expect(JSON.stringify(user)).not.toContain(token);
    });

    it('resets the password once, ends all sessions and replaces the old password', async () => {
      const email = 'reset@example.test';
      const old = await api.user(email);
      const client = api.client();
      await client.fetchCsrf();
      await client.post('/auth/password/forgot', { email });
      const token = api.outbox.tokenFor(email, 'reset-password');
      const body = { token, newPassword: 'a brand new password' };
      expect((await client.post('/auth/password/reset', body)).status).toBe(200);
      expect((await client.post('/auth/password/reset', body)).status).toBe(400);
      expect((await old.get('/auth/me')).status).toBe(401);
      expect((await api.client().login(email)).status).toBe(401);
      expect((await api.client().login(email, 'a brand new password')).status).toBe(200);
    });

    it('rejects an expired reset token', async () => {
      const email = 'late@example.test';
      const client = await api.user(email);
      await client.post('/auth/password/forgot', { email });
      await users().updateOne({ email }, { $set: { 'passwordReset.expiresAt': new Date(0) } });
      const token = api.outbox.tokenFor(email, 'reset-password');
      const body = { token, newPassword: 'a brand new password' };
      expect((await client.post('/auth/password/reset', body)).status).toBe(400);
    });

    it('tells the reader when the verification and reset links expire', async () => {
      const email = 'expiry@example.test';
      const client = await api.user(email, false);
      await client.post('/auth/password/forgot', { email });
      const expiry = (template: 'verify-email' | 'reset-password') =>
        api.outbox.messages.find((m) => m.to === email && m.template === template)!.expiresAt!;
      const minutesLeft = (date: Date) => Math.round((date.getTime() - Date.now()) / 60_000);
      expect(minutesLeft(expiry('verify-email'))).toBe(24 * 60);
      expect(minutesLeft(expiry('reset-password'))).toBe(30);
    });

    it('answers the same for unknown emails and sends nothing', async () => {
      const client = api.client();
      await client.fetchCsrf();
      const count = api.outbox.messages.length;
      const reply = await client.post('/auth/password/forgot', { email: 'ghost@example.test' });
      expect(reply.status).toBe(202);
      expect(api.outbox.messages).toHaveLength(count);
    });
  });
});
