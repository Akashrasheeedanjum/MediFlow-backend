import type { Migration } from './migrations';

/**
 * Product import: creates `product_imports` (one record per upload with its totals and status)
 * and `product_import_rows` (one record per spreadsheet row) with their indexes, every one
 * starting with the company. No permission changes: imports use `catalog.manage` and
 * `catalog.costs.read`. No record is rewritten.
 */
export const productImport: Migration = {
  id: '0009-product-import',
  async up(connection) {
    for (const name of ['ProductImport', 'ProductImportRow']) {
      const model = connection.model(name);
      await model.createCollection();
      await model.createIndexes();
    }
  },
};
