import { getConnectionToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { Mailer, type MailMessage } from '../../src/core/contracts/mailer';
import { MigrationRunner } from '../../src/infrastructure/database/migrations/migration-runner';
import { PlatformSettingsRepository } from '../../src/modules/platform/domain/platform-settings';
import { AccessCatalogService } from '../../src/modules/tenancy/application/access-catalog.service';

export const PASSWORD = 'correct horse battery';
export const ORIGIN = 'http://localhost:3000';

export class Outbox extends Mailer {
  readonly messages: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.messages.push(message);
    return Promise.resolve();
  }

  tokenFor(to: string, template: MailMessage['template']): string {
    const found = this.messages.filter((m) => m.to === to && m.template === template).at(-1);
    if (!found?.token) throw new Error(`No ${template} message`);
    return found.token;
  }
}

export interface Reply<T = any> {
  status: number;
  body: { success: boolean; data: T; error: { code: string; details?: unknown }; meta: any };
  headers: Record<string, any>;
}

type Method = 'get' | 'post' | 'put' | 'delete';

/** Minimal browser: keeps cookies and attaches the CSRF token. */
export class Client {
  readonly cookies = new Map<string, string>();
  private csrf = '';

  constructor(private readonly server: Server) {}

  clone(): Client {
    const copy = new Client(this.server);
    this.cookies.forEach((value, key) => copy.cookies.set(key, value));
    copy.csrf = this.csrf;
    return copy;
  }

  async fetchCsrf(): Promise<void> {
    this.csrf = (await this.send<{ csrfToken: string }>('get', '/auth/csrf')).body.data.csrfToken;
  }

  async send<T = any>(
    method: Method,
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<Reply<T>> {
    const call = request(this.server)
      [method](`/api/v1${path}`)
      .set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    if (method !== 'get') void call.set({ origin: ORIGIN, 'x-csrf-token': this.csrf });
    void call.set(headers);
    const response = await (body ? call.send(body) : call);
    for (const line of (response.headers['set-cookie'] as unknown as string[]) ?? []) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) this.cookies.set(name!, value);
      else this.cookies.delete(name!);
    }
    return response;
  }

  /** A multipart POST with one file, as a browser form sends it. */
  async upload<T = any>(
    path: string,
    field: string,
    file: Buffer,
    name: string,
  ): Promise<Reply<T>> {
    return request(this.server)
      .post(`/api/v1${path}`)
      .set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '))
      .set({ origin: ORIGIN, 'x-csrf-token': this.csrf })
      .attach(field, file, name);
  }

  get<T = any>(path: string) {
    return this.send<T>('get', path);
  }
  post<T = any>(path: string, body: object = {}) {
    return this.send<T>('post', path, body);
  }
  put<T = any>(path: string, body: object = {}) {
    return this.send<T>('put', path, body);
  }
  delete<T = any>(path: string) {
    return this.send<T>('delete', path);
  }

  async login(email: string, password = PASSWORD): Promise<Reply> {
    await this.fetchCsrf();
    const reply = await this.post('/auth/login', { email, password });
    await this.fetchCsrf();
    return reply;
  }

  async selectTenant(tenantId: string | null): Promise<Reply> {
    return this.post('/auth/tenant', { tenantId });
  }
}

export interface ApiContext {
  app: NestExpressApplication;
  connection: Connection;
  outbox: Outbox;
  client(): Client;
  /** Registered, logged in and, unless told otherwise, with a verified email. */
  user(email: string, verified?: boolean): Promise<Client>;
  /** Invites the email with the role and joins as a new user, with the tenant selected. */
  join(owner: Client, email: string, roleKey: string, locationId?: string | null): Promise<Client>;
  close(): Promise<void>;
}

/** Self-registration is off by default in the product. Most tests need it to create users. */
export async function createApiContext(selfRegistration = true): Promise<ApiContext> {
  const outbox = new Outbox();
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(Mailer)
    .useValue(outbox)
    .compile();
  const app = module.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(app);
  await app.init();
  const connection = app.get<Connection>(getConnectionToken());
  await app.get(MigrationRunner).run();
  await app.get(AccessCatalogService).seed();
  if (selfRegistration) {
    const settings = app.get(PlatformSettingsRepository, { strict: false });
    await settings.save({ selfRegistration: true, requireApproval: false });
  }
  await app.listen(0, '127.0.0.1');
  const server = app.getHttpServer();
  const client = () => new Client(server);

  const user = async (email: string, verified = true) => {
    const c = client();
    await c.fetchCsrf();
    await c.post('/auth/register', { email, password: PASSWORD, displayName: 'Test' });
    await c.login(email);
    if (verified) {
      await c.post('/auth/email/verify', { token: outbox.tokenFor(email, 'verify-email') });
    }
    return c;
  };

  return {
    app,
    connection,
    outbox,
    client,
    user,
    join: async (owner, email, roleKey, locationId = null) => {
      const roles = (await owner.get<{ id: string; key: string }[]>('/tenant/roles')).body.data;
      const roleId = roles.find(({ key }) => key === roleKey)!.id;
      const assignments = [{ roleId, locationId }];
      await owner.post('/tenant/invitations', { email, assignments });
      const member = await user(email);
      const token = outbox.tokenFor(email, 'tenant-invitation');
      const tenant = await member.post<{ id: string }>('/tenants/invitations/accept', { token });
      await member.selectTenant(tenant.body.data.id);
      return member;
    },
    close: async () => {
      if (!connection.name.startsWith('test_')) throw new Error('Refusing to drop this database');
      await connection.dropDatabase();
      await app.close();
    },
  };
}

/** Creates a tenant owned by the client and selects it. */
export async function createTenant(client: Client, slug: string): Promise<string> {
  const reply = await client.post<{ id: string }>('/tenants', { name: `Tenant ${slug}`, slug });
  await client.selectTenant(reply.body.data.id);
  return reply.body.data.id;
}

/** Roles whose permissions tests can rely on, whatever the product's templates contain. */
export async function addTestRoles(owner: Client): Promise<void> {
  const basic = ['tenant.read', 'locations.read'];
  const roles = {
    viewer: basic,
    staff: [...basic, 'members.read'],
    manager: [...basic, 'members.read', 'invitations.manage', 'roles.read'],
  };
  for (const [key, permissions] of Object.entries(roles)) {
    await owner.post('/tenant/roles', { key, name: key, permissions });
  }
}

export const companyWide = (...roleIds: string[]) =>
  roleIds.map((roleId) => ({ roleId, locationId: null }));
