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
 * Settings collections, and the new permissions for the starting roles of existing companies.
 * Custom roles stay as they are. Owners get every permission from the seed.
 */
export const phase2c: Migration = {
  id: '0003-phase-2c',
  async up(connection) {
    const roles = connection.collection('roles');
    const companyRoles = { tenantId: { $ne: null } };
    await roles.updateMany(
      { ...companyRoles, key: { $in: READERS } },
      { $addToSet: { permissions: 'settings.read' } },
    );
    await roles.updateMany(
      { ...companyRoles, key: { $in: MANAGERS } },
      { $addToSet: { permissions: 'settings.manage' } },
    );
    for (const name of ['CompanySettings', 'TaxClass', 'DocumentSeries', 'DocumentCounter']) {
      const model = connection.model(name);
      await model.createCollection();
      await model.createIndexes();
    }
  },
};
