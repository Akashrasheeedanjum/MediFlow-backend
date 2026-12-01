import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import type { INestApplicationContext, Type } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { AppModule } from '../../src/app.module';
import { MigrationRunner } from '../../src/infrastructure/database/migrations/migration-runner';

export interface DatabaseContext {
  connection: Connection;
  get<T>(token: Type<T> | (abstract new (...args: never[]) => T)): T;
  close(): Promise<void>;
}

/** Real app wiring on this test file's own database, which is dropped on close. */
export async function createDatabaseContext(): Promise<DatabaseContext> {
  const app: INestApplicationContext = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  await app.init();
  const connection = app.get<Connection>(getConnectionToken());
  await app.get(MigrationRunner).run();
  return {
    connection,
    get: (token) => app.get(token as never),
    close: async () => {
      if (!connection.name.startsWith('test_')) throw new Error('Refusing to drop this database');
      await connection.dropDatabase();
      await app.close();
    },
  };
}
