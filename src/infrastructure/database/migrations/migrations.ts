import type { Connection } from 'mongoose';

import { phase2b } from './0002-phase-2b';
import { phase2c } from './0003-phase-2c';
import { phase2d } from './0004-phase-2d';
import { phase3a } from './0005-phase-3a';
import { phase3b } from './0006-phase-3b';
import { phase3c } from './0007-phase-3c';
import { phase3dTo3g } from './0008-phase-3d-3g';
import { productImport } from './0009-product-import';
import { phase4 } from './0010-phase-4';
import { phase5 } from './0011-phase-5';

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
  phase3a,
  phase3b,
  phase3c,
  phase3dTo3g,
  productImport,
  phase4,
  phase5,
];
