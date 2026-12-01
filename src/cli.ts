import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { MigrationRunner } from './infrastructure/database/migrations/migration-runner';
import { createOneTimeToken } from './core/security/one-time-token';
import { MembershipDirectory } from './modules/access-control/domain/repositories/membership.repository';
import { AccountService } from './modules/auth/application/account.service';
import { PasswordHasher } from './modules/auth/application/contracts/password-hasher';
import { AuditLog } from './modules/audit/domain/audit-log';
import { UserRepository } from './modules/identity/domain/repositories/user.repository';
import { AccessCatalogService } from './modules/tenancy/application/access-catalog.service';

const print = (line: string) => process.stdout.write(`${line}\n`);

type Get = <T>(token: abstract new (...a: never[]) => T) => T;

async function withApp(work: (get: Get) => Promise<void>) {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    await work((token) => app.get(token as never));
  } finally {
    await app.close();
  }
}

async function grantPlatformRole(get: Get, userId: string): Promise<void> {
  const role = await get(AccessCatalogService).ensureSuperAdminRole();
  await get(UserRepository).addPlatformRole(userId, role.id);
  await get(AuditLog).recordPlatform({
    action: 'platform.super-admin.granted',
    actorId: null,
    targetType: 'user',
    targetId: userId,
    requestId: 'cli',
    ip: '',
  });
}

const commands: Record<string, (...args: string[]) => Promise<void>> = {
  migrate: () =>
    withApp(async (get) => {
      const applied = await get(MigrationRunner).run();
      print(applied.length ? `Applied: ${applied.join(', ')}` : 'Nothing to migrate');
    }),

  seed: () =>
    withApp(async (get) => {
      await get(AccessCatalogService).seed();
      print('Permissions and platform roles are up to date');
    }),

  /** The person sets the password with the emailed reset link, which also verifies the address. */
  'create-admin': (email, name) =>
    withApp(async (get) => {
      if (!email || !name) throw new Error('Usage: create-admin <email> "<name>"');
      const passwordHash = await get(PasswordHasher).hash(createOneTimeToken());
      const user = await get(UserRepository).create({ email, displayName: name, passwordHash });
      if (!user) throw new Error('An account with this email exists already');
      await grantPlatformRole(get, user.id);
      const client = { requestId: 'cli', ip: '', userAgent: '' };
      await get(AccountService).forgotPassword(email, client);
      print('Platform Super Admin created. A link to set the password was sent');
    }),

  'grant-super-admin': (email) =>
    withApp(async (get) => {
      const user = email ? await get(UserRepository).findByEmail(email) : null;
      if (!user?.emailVerified || user.status !== 'active') {
        throw new Error('No active user with this email and a verified address was found');
      }
      if ((await get(MembershipDirectory).listActive(user.id)).length > 0) {
        throw new Error('A member of a company cannot become a platform admin. Use create-admin');
      }
      await grantPlatformRole(get, user.id);
      print('Platform Super Admin granted');
    }),
};

async function main(): Promise<void> {
  const [, , name = '', ...args] = process.argv;
  const command = commands[name];
  if (!command) throw new Error(`Usage: cli <${Object.keys(commands).join('|')}>`);
  await command(...args);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Command failed'}\n`);
  process.exitCode = 1;
});
