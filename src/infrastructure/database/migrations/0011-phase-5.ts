import type { Migration } from './migrations';

// Copies on purpose: a migration must not change when the catalog changes later.
const COUNTER = [
  'customers.read',
  'customers.manage',
  'pos.access',
  'sales.read',
  'sales.create',
  'sales.payments.manage',
];
const ALL_SALES = [...COUNTER, 'sales.discount', 'sales.returns.manage', 'sales.cancel'];
const GRANTS: Readonly<Record<string, readonly string[]>> = {
  'company-owner': ALL_SALES,
  'company-admin': ALL_SALES,
  'branch-manager': ALL_SALES,
  cashier: COUNTER,
  pharmacist: COUNTER,
  'inventory-manager': ['sales.read', 'sales.returns.manage'],
  accountant: ['customers.read', 'sales.read'],
};

/**
 * Phase 5, POS and sales. Grants the new permissions to the starting roles of existing companies,
 * by role key (custom roles stay as they are; platform roles have no company and are never
 * matched; Procurement, Marketing and Website managers get nothing). Creates `customers`, `sales`
 * and `sale_returns` with their indexes, every one starting with the company. No record is
 * rewritten. `$addToSet` and index creation make a second run change nothing.
 */
export const phase5: Migration = {
  id: '0011-phase-5',
  async up(connection) {
    const roles = connection.collection('roles');
    for (const [key, permissions] of Object.entries(GRANTS)) {
      await roles.updateMany(
        { tenantId: { $ne: null }, key },
        { $addToSet: { permissions: { $each: [...permissions] } } },
      );
    }
    for (const name of ['Customer', 'Sale', 'SaleReturn']) {
      const model = connection.model(name);
      await model.createCollection();
      await model.createIndexes();
    }
  },
};
