import type { Migration } from './migrations';

// Copies on purpose: a migration must not change when the catalog changes later.
const TRANSFER_MANAGERS = ['company-admin', 'branch-manager', 'inventory-manager'];
const TRANSFER_RECEIVERS = ['company-admin', 'branch-manager', 'inventory-manager', 'pharmacist'];
const BUCKETS = ['available', 'reserved', 'damaged', 'inTransit'];

/**
 * Phases 3d to 3g. Grants `transfers.manage` and `transfers.receive` to the starting roles of
 * existing companies (custom roles stay as they are; owners get every permission from the seed).
 * Creates `stock_transfers` and `stock_reorder_levels` with their indexes, adds the new indexes
 * of balances, movements and stock documents, and extends the validator of `stock_balances` to
 * the new `inTransit` bucket, which may never go below zero either. No record is rewritten:
 * balances without `inTransit` read as 0.
 */
export const phase3dTo3g: Migration = {
  id: '0008-phase-3d-3g',
  async up(connection) {
    const roles = connection.collection('roles');
    const companyRoles = { tenantId: { $ne: null } };
    const grant = (keys: string[], permission: string) =>
      roles.updateMany(
        { ...companyRoles, key: { $in: keys } },
        { $addToSet: { permissions: permission } },
      );
    await grant(TRANSFER_MANAGERS, 'transfers.manage');
    await grant(TRANSFER_RECEIVERS, 'transfers.receive');

    for (const name of [
      'StockTransfer',
      'StockReorderLevel',
      'StockBalance',
      'StockMovement',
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
