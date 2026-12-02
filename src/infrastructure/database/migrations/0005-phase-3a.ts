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
const MANAGERS = ['company-admin', 'pharmacist', 'inventory-manager'];
const COST_READERS = [
  'company-admin',
  'branch-manager',
  'inventory-manager',
  'procurement-manager',
  'accountant',
];
const STARTER_UNITS = [
  { code: 'TAB', name: 'Tablet' },
  { code: 'CAP', name: 'Capsule' },
  { code: 'STRIP', name: 'Strip' },
  { code: 'BOX', name: 'Box' },
  { code: 'BTL', name: 'Bottle' },
  { code: 'VIAL', name: 'Vial' },
  { code: 'AMP', name: 'Ampoule' },
  { code: 'PC', name: 'Piece' },
  { code: 'PACK', name: 'Pack' },
  { code: 'TUBE', name: 'Tube' },
  { code: 'SACHET', name: 'Sachet' },
];

/**
 * Catalog foundations: units, categories and brands, the catalog permissions for the starting roles
 * of existing companies, and the starter units for every existing company. Custom roles stay as
 * they are; owners get every permission from the seed. Units a company already has, by code, are
 * left untouched, so the migration can run again.
 */
export const phase3a: Migration = {
  id: '0005-phase-3a',
  async up(connection) {
    const roles = connection.collection('roles');
    const companyRoles = { tenantId: { $ne: null } };
    const grant = (keys: string[], permission: string) =>
      roles.updateMany(
        { ...companyRoles, key: { $in: keys } },
        { $addToSet: { permissions: permission } },
      );
    await grant(READERS, 'catalog.read');
    await grant(MANAGERS, 'catalog.manage');
    await grant(COST_READERS, 'catalog.costs.read');

    for (const name of ['Unit', 'Brand', 'Category']) {
      const model = connection.model(name);
      await model.createCollection();
      await model.createIndexes();
    }

    const units = connection.collection('units');
    const tenants = connection.collection('tenants').find({}, { projection: { _id: 1 } });
    for await (const { _id: tenantId } of tenants) {
      for (const { code, name } of STARTER_UNITS) {
        const now = new Date();
        await units.updateOne(
          { tenantId, code },
          { $setOnInsert: { name, status: 'active', createdAt: now, updatedAt: now } },
          { upsert: true },
        );
      }
    }
  },
};
