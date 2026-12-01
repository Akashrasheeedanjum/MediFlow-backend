import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { MigrationRunner } from './infrastructure/database/migrations/migration-runner';
import { AuditLog } from './modules/audit/domain/audit-log';
import { UserRepository } from './modules/identity/domain/repositories/user.repository';
import { AccessCatalogService } from './modules/tenancy/application/access-catalog.service';

const print = (line: string) => process.stdout.write(`${line}\n`);

async function withApp(
  work: (get: <T>(token: abstract new (...a: never[]) => T) => T) => Promise<void>,
) {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    await work((token) => app.get(token as never));
  } finally {
    await app.close();
  }
}

const commands: Record<string, (argument?: string) => Promise<void>> = {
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

  'grant-super-admin': (email) =>
    withApp(async (get) => {
      const user = email ? await get(UserRepository).findByEmail(email) : null;
      if (!user?.emailVerified || user.status !== 'active') {
        throw new Error('No active user with this email and a verified address was found');
      }
      const role = await get(AccessCatalogService).ensureSuperAdminRole();
      await get(UserRepository).addPlatformRole(user.id, role.id);
      await get(AuditLog).recordPlatform({
        action: 'platform.super-admin.granted',
        actorId: null,
        targetType: 'user',
        targetId: user.id,
        requestId: 'cli',
        ip: '',
      });
      print('Super Admin granted');
    }),
};

async function main(): Promise<void> {
  const [, , name = '', argument] = process.argv;
  const command = commands[name];
  if (!command) throw new Error(`Usage: cli <${Object.keys(commands).join('|')}>`);
  await command(argument);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Command failed'}\n`);
  process.exitCode = 1;
});
