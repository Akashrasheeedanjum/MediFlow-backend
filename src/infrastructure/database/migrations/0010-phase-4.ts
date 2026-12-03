import type { Migration } from './migrations';

// Copies on purpose: a migration must not change when the catalog changes later.
const ALL_PROCUREMENT = [
  'suppliers.read',
  'suppliers.manage',
  'procurement.read',
  'purchase-orders.manage',
  'goods-receiving.manage',
  'supplier-invoices.read',
  'supplier-invoices.manage',
  'purchase-returns.manage',
];
const GRANTS: Readonly<Record<string, readonly string[]>> = {
  'company-owner': ALL_PROCUREMENT,
  'company-admin': ALL_PROCUREMENT,
  'procurement-manager': ALL_PROCUREMENT,
  'branch-manager': ['suppliers.read', 'procurement.read', 'goods-receiving.manage'],
  'inventory-manager': [
    'suppliers.read',
    'procurement.read',
    'goods-receiving.manage',
    'purchase-returns.manage',
  ],
  accountant: [
    'suppliers.read',
    'procurement.read',
    'supplier-invoices.read',
    'supplier-invoices.manage',
  ],
};

/**
 * Phase 4, procurement. Grants the new permissions to the starting roles of existing companies,
 * by role key (custom roles stay as they are; platform roles have no company and are never
 * matched). Creates `suppliers`, `purchase_orders`, `goods_receipts`, `supplier_invoices` and
 * `purchase_returns` with their indexes, every one starting with the company. No record is
 * rewritten. `$addToSet` and index creation make a second run change nothing.
 */
export const phase4: Migration = {
  id: '0010-phase-4',
  async up(connection) {
    const roles = connection.collection('roles');
    for (const [key, permissions] of Object.entries(GRANTS)) {
      await roles.updateMany(
        { tenantId: { $ne: null }, key },
        { $addToSet: { permissions: { $each: [...permissions] } } },
      );
    }
    for (const name of [
      'Supplier',
      'PurchaseOrder',
      'GoodsReceipt',
      'SupplierInvoice',
      'PurchaseReturn',
    ]) {
      const model = connection.model(name);
      await model.createCollection();
      await model.createIndexes();
    }
  },
};
