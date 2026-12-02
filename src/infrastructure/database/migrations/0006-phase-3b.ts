import type { Migration } from './migrations';

/**
 * Products and the barcode registry. Only new collections and their indexes: no existing record is
 * read or changed. Product and category custom fields need no migration.
 */
export const phase3b: Migration = {
  id: '0006-phase-3b',
  async up(connection) {
    for (const name of ['Product', 'ProductCode']) {
      const model = connection.model(name);
      await model.createCollection();
      await model.createIndexes();
    }
  },
};
