import type { Migration } from './migrations';

// Copies on purpose: a migration must not change when the catalog changes later.
const READERS = [
  'company-admin',
  'branch-manager',
  'pharmacist',
  'cashier',
  'inventory-manager',
  'procurement-manager',
  'accountant',
];
const ADJUSTERS = ['company-admin', 'branch-manager', 'inventory-manager'];
const BUCKETS = ['available', 'reserved', 'damaged'];

/**
 * Stock: batches (unique per product and number, rule R1), balances with a database rule that no
 * bucket goes below zero, append-only movements, location guards (rule R3) and stock documents.
 * Grants the inventory permissions to the starting roles of existing companies; custom roles stay
 * as they are, owners get every permission from the seed. Products are not rewritten: a missing
 * `tracksBatches` reads as true, a missing `stockStarted` as false.
 */
export const phase3c: Migration = {
  id: '0007-phase-3c',
  async up(connection) {
    const roles = connection.collection('roles');
    const companyRoles = { tenantId: { $ne: null } };
    const grant = (keys: string[], permission: string) =>
      roles.updateMany(
        { ...companyRoles, key: { $in: keys } },
        { $addToSet: { permissions: permission } },
      );
    await grant(READERS, 'inventory.read');
    await grant(ADJUSTERS, 'inventory.adjust');

    for (const name of [
      'Batch',
      'StockBalance',
      'StockMovement',
      'StockLocationGuard',
      'StockAdjustment',
    ]) {
      const model = connection.model(name);
      await model.createCollection();
      await model.createIndexes();
    }
    await connection.db!.command({
      collMod: 'stock_balances',
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          required: ['tenantId', 'locationId', 'productId'],
          properties: Object.fromEntries(
            BUCKETS.map((name) => [
              name,
              { bsonType: ['int', 'long', 'double', 'decimal'], minimum: 0 },
            ]),
          ),
        },
      },
      validationLevel: 'strict',
      validationAction: 'error',
    });
  },
};
