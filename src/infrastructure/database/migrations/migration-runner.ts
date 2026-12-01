import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { migrations } from './migrations';

interface Applied {
  _id: string;
  appliedAt: Date;
}

/**
 * Applies pending migrations in order. Run it as one deployment step, not from every instance.
 * Migrations must be idempotent, because one that fails half-way is run again.
 */
@Injectable()
export class MigrationRunner {
  private readonly logger = new Logger(MigrationRunner.name);

  constructor(@InjectConnection() private readonly connection: Connection) {}

  async run(): Promise<string[]> {
    const ledger = this.connection.collection<Applied>('schema_migrations');
    const done = new Set((await ledger.find().toArray()).map((row) => row._id));
    const applied: string[] = [];
    for (const migration of migrations.filter(({ id }) => !done.has(id))) {
      await migration.up(this.connection);
      await ledger.insertOne({ _id: migration.id, appliedAt: new Date() });
      this.logger.log(`Applied migration ${migration.id}`);
      applied.push(migration.id);
    }
    return applied;
  }
}
