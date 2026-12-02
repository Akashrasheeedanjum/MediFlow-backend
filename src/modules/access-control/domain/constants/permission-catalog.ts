export type PermissionScope = 'tenant' | 'platform';

export interface PermissionDefinition {
  readonly key: string;
  readonly scope: PermissionScope;
  readonly description: string;
}

/**
 * Permissions that code enforces. Which roles hold them is data: each tenant edits its own roles.
 */
export const PERMISSION = {
  membersRead: 'members.read',
  membersManage: 'members.manage',
  invitationsManage: 'invitations.manage',
  rolesRead: 'roles.read',
  rolesManage: 'roles.manage',
  auditRead: 'audit.read',
  tenantRead: 'tenant.read',
  locationsRead: 'locations.read',
  locationsManage: 'locations.manage',
  employeesRead: 'employees.read',
  employeesManage: 'employees.manage',
  settingsRead: 'settings.read',
  settingsManage: 'settings.manage',
  customFieldsRead: 'customFields.read',
  customFieldsManage: 'customFields.manage',
  catalogRead: 'catalog.read',
  catalogManage: 'catalog.manage',
  catalogCostsRead: 'catalog.costs.read',
  inventoryRead: 'inventory.read',
  inventoryAdjust: 'inventory.adjust',
  transfersManage: 'transfers.manage',
  transfersReceive: 'transfers.receive',
  platformTenantsRead: 'platform.tenants.read',
  platformTenantsManage: 'platform.tenants.manage',
  platformAuditRead: 'platform.audit.read',
  platformSettingsManage: 'platform.settings.manage',
} as const;

const tenant = (key: string, description: string): PermissionDefinition => ({
  key,
  scope: 'tenant',
  description,
});
const platform = (key: string, description: string): PermissionDefinition => ({
  key,
  scope: 'platform',
  description,
});

export const PERMISSION_CATALOG: readonly PermissionDefinition[] = [
  tenant(PERMISSION.tenantRead, 'View organization details'),
  tenant(PERMISSION.membersRead, 'View members'),
  tenant(PERMISSION.membersManage, 'Change member roles and remove members'),
  tenant(PERMISSION.invitationsManage, 'Invite people and revoke invitations'),
  tenant(PERMISSION.rolesRead, 'View roles and permissions'),
  tenant(PERMISSION.rolesManage, 'Create, edit and delete roles'),
  tenant(PERMISSION.auditRead, 'View the organization audit log'),
  tenant(PERMISSION.locationsRead, 'View branches and warehouses'),
  tenant(PERMISSION.locationsManage, 'Create, edit and deactivate branches and warehouses'),
  tenant(PERMISSION.employeesRead, 'View employees'),
  tenant(PERMISSION.employeesManage, 'Create and edit employees'),
  tenant(PERMISSION.settingsRead, 'View currency, time zone, tax classes and document numbers'),
  tenant(PERMISSION.settingsManage, 'Change company settings, tax classes and document numbers'),
  tenant(PERMISSION.customFieldsRead, 'View custom field definitions'),
  tenant(PERMISSION.customFieldsManage, 'Create, edit, reorder and deactivate custom fields'),
  tenant(PERMISSION.catalogRead, 'View products, categories, brands and units'),
  tenant(
    PERMISSION.catalogManage,
    'Create, edit and deactivate products, categories, brands and units',
  ),
  tenant(PERMISSION.catalogCostsRead, 'View cost prices of products'),
  tenant(PERMISSION.inventoryRead, 'View stock, batches, movements, stock documents and reports'),
  tenant(
    PERMISSION.inventoryAdjust,
    'Post opening stock and stock adjustments, and set reorder levels',
  ),
  tenant(PERMISSION.transfersManage, 'Create, dispatch and cancel stock transfers from a location'),
  tenant(PERMISSION.transfersReceive, 'Receive stock transfers at a location'),
  platform(PERMISSION.platformTenantsRead, 'View tenants'),
  platform(PERMISSION.platformTenantsManage, 'Create, approve, suspend and reactivate tenants'),
  platform(PERMISSION.platformAuditRead, 'View the platform audit log'),
  platform(PERMISSION.platformSettingsManage, 'Change platform settings'),
];

const keysOf = (scope: PermissionScope) =>
  PERMISSION_CATALOG.filter((entry) => entry.scope === scope).map(({ key }) => key);

export const TENANT_PERMISSIONS = keysOf('tenant');
export const PLATFORM_PERMISSIONS = keysOf('platform');

export const OWNER_ROLE_KEY = 'company-owner';
export const SUPER_ADMIN_ROLE_KEY = 'platform-super-admin';

const BASIC = [
  PERMISSION.tenantRead,
  PERMISSION.locationsRead,
  PERMISSION.settingsRead,
  PERMISSION.customFieldsRead,
  PERMISSION.catalogRead,
];
const COSTS = PERMISSION.catalogCostsRead;
const CATALOG_EDITOR = [PERMISSION.catalogManage];
const STOCK_READ = PERMISSION.inventoryRead;
const STOCK_ADJUST = PERMISSION.inventoryAdjust;
const TRANSFER = PERMISSION.transfersManage;
const RECEIVE = PERMISSION.transfersReceive;

/**
 * Starting roles copied into each new tenant. After that, the tenant's copy is authoritative.
 * Permissions of later modules are added together with those modules.
 */
export const TENANT_ROLE_TEMPLATES: readonly {
  key: string;
  name: string;
  permissions: readonly string[];
}[] = [
  { key: OWNER_ROLE_KEY, name: 'Company Owner', permissions: TENANT_PERMISSIONS },
  { key: 'company-admin', name: 'Company Admin', permissions: TENANT_PERMISSIONS },
  {
    key: 'branch-manager',
    name: 'Branch Manager',
    permissions: [
      ...BASIC,
      PERMISSION.employeesRead,
      PERMISSION.employeesManage,
      COSTS,
      STOCK_READ,
      STOCK_ADJUST,
      TRANSFER,
      RECEIVE,
    ],
  },
  // Catalog changes need the permission company-wide; at one branch it only reads.
  {
    key: 'pharmacist',
    name: 'Pharmacist',
    permissions: [...BASIC, ...CATALOG_EDITOR, STOCK_READ, RECEIVE],
  },
  { key: 'cashier', name: 'Cashier', permissions: [...BASIC, STOCK_READ] },
  {
    key: 'inventory-manager',
    name: 'Inventory Manager',
    permissions: [...BASIC, ...CATALOG_EDITOR, COSTS, STOCK_READ, STOCK_ADJUST, TRANSFER, RECEIVE],
  },
  {
    key: 'procurement-manager',
    name: 'Procurement Manager',
    permissions: [...BASIC, COSTS, STOCK_READ],
  },
  { key: 'accountant', name: 'Accountant', permissions: [...BASIC, COSTS, STOCK_READ] },
  { key: 'marketing-manager', name: 'Marketing Manager', permissions: BASIC },
  { key: 'website-manager', name: 'Website Manager', permissions: BASIC },
];
