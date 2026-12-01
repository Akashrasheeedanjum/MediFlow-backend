import { Types } from 'mongoose';
import type { Migration } from './migrations';

// A copy on purpose: a migration must not change when the catalog changes later.
const BASIC = ['tenant.read', 'locations.read'];
const NEW_ROLES = [
  ['branch-manager', 'Branch Manager', [...BASIC, 'employees.read', 'employees.manage']],
  ['pharmacist', 'Pharmacist', BASIC],
  ['cashier', 'Cashier', BASIC],
  ['inventory-manager', 'Inventory Manager', BASIC],
  ['procurement-manager', 'Procurement Manager', BASIC],
  ['accountant', 'Accountant', BASIC],
  ['marketing-manager', 'Marketing Manager', BASIC],
  ['website-manager', 'Website Manager', BASIC],
] as const;
const NEW_PERMISSIONS = [
  'locations.read',
  'locations.manage',
  'employees.read',
  'employees.manage',
];
const RENAMED = [
  ['tenant-owner', 'company-owner', 'Company Owner'],
  ['tenant-admin', 'company-admin', 'Company Admin'],
] as const;

/** Uses the driver directly: the schemas describe the new form, and all companies are changed. */
export const phase2b: Migration = {
  id: '0002-phase-2b',
  async up(connection) {
    const roles = connection.collection('roles');
    for (const [from, key, name] of RENAMED) {
      await roles.updateMany(
        { key: from, tenantId: { $ne: null } },
        { $set: { key, name }, $addToSet: { permissions: { $each: NEW_PERMISSIONS } } },
      );
    }
    await roles.updateMany(
      { key: 'super-admin', tenantId: null },
      { $set: { key: 'platform-super-admin', name: 'Platform Super Admin' } },
    );

    const toAssignments = [
      {
        $set: {
          assignments: {
            $map: { input: '$roleIds', as: 'id', in: { roleId: '$$id', locationId: null } },
          },
        },
      },
      { $unset: 'roleIds' },
    ];
    for (const name of ['memberships', 'invitations']) {
      await connection.collection(name).updateMany({ roleIds: { $exists: true } }, toAssignments);
    }

    const tenants = connection.collection('tenants');
    await tenants.updateMany({ ownerAssignedAt: { $exists: false } }, [
      { $set: { ownerAssignedAt: '$createdAt', adminEmail: '' } },
    ]);
    for await (const { _id } of tenants.find({}, { projection: { _id: 1 } })) {
      for (const [key, name, permissions] of NEW_ROLES) {
        const now = new Date();
        await roles.updateOne(
          { tenantId: new Types.ObjectId(String(_id)), key },
          { $setOnInsert: { name, permissions: [...permissions], createdAt: now, updatedAt: now } },
          { upsert: true },
        );
      }
    }

    const memberships = connection.collection('memberships');
    const outdated = 'tenantId_1_roleIds_1_status_1';
    const indexes = await memberships.indexes().catch(() => []);
    if (indexes.some(({ name }) => name === outdated)) await memberships.dropIndex(outdated);
    for (const model of Object.values(connection.models)) {
      await model.createCollection();
      await model.createIndexes();
    }
  },
};
