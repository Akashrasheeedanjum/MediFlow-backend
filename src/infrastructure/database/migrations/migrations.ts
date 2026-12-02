import type { Connection } from 'mongoose';

import { phase2b } from './0002-phase-2b';
import { phase2c } from './0003-phase-2c';
import { phase2d } from './0004-phase-2d';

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
  phase2b,
  phase2c,
  phase2d,
];
