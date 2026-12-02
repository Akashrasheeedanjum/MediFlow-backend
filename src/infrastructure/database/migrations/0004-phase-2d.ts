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
  'marketing-manager',
  'website-manager',
];
const MANAGERS = ['company-admin'];

/**
 * Custom field collections, and the new permissions for the starting roles of existing
 * companies. Custom roles stay as they are. Owners get every permission from the seed.
 * Employees and locations are not touched: records without custom fields read as empty.
 */
export const phase2d: Migration = {
  id: '0004-phase-2d',
  async up(connection) {
    const roles = connection.collection('roles');
    const companyRoles = { tenantId: { $ne: null } };
    await roles.updateMany(
      { ...companyRoles, key: { $in: READERS } },
      { $addToSet: { permissions: 'customFields.read' } },
    );
    await roles.updateMany(
      { ...companyRoles, key: { $in: MANAGERS } },
      { $addToSet: { permissions: 'customFields.manage' } },
    );
    for (const name of ['CustomFieldDefinition', 'CustomFieldCounter']) {
      const model = connection.model(name);
      await model.createCollection();
      await model.createIndexes();
    }
  },
};
