import type { Connection } from 'mongoose';

export interface Migration {
  readonly id: string;
  up(connection: Connection): Promise<void>;
}

/** Append only. Never edit a migration that has run anywhere else than on your machine. */
export const migrations: readonly Migration[] = [
  {
    id: '0001-initial-collections-and-indexes',
    async up(connection) {
      for (const model of Object.values(connection.models)) {
        await model.createCollection();
        await model.createIndexes();
      }
    },
  },
];
