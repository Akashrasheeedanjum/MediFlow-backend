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
  suppliersRead: 'suppliers.read',
  suppliersManage: 'suppliers.manage',
  procurementRead: 'procurement.read',
  purchaseOrdersManage: 'purchase-orders.manage',
  goodsReceivingManage: 'goods-receiving.manage',
  supplierInvoicesRead: 'supplier-invoices.read',
  supplierInvoicesManage: 'supplier-invoices.manage',
  purchaseReturnsManage: 'purchase-returns.manage',
  customersRead: 'customers.read',
  customersManage: 'customers.manage',
  posAccess: 'pos.access',
  salesRead: 'sales.read',
  salesCreate: 'sales.create',
  salesDiscount: 'sales.discount',
  salesPaymentsManage: 'sales.payments.manage',
  salesReturnsManage: 'sales.returns.manage',
  salesCancel: 'sales.cancel',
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
  tenant(PERMISSION.suppliersRead, 'View suppliers'),
  tenant(PERMISSION.suppliersManage, 'Create, edit, deactivate and delete suppliers'),
  tenant(
    PERMISSION.procurementRead,
    'View purchase orders, goods received notes and purchase returns at a location',
  ),
  tenant(
    PERMISSION.purchaseOrdersManage,
    'Create, edit, submit and cancel purchase orders for a location',
  ),
  tenant(PERMISSION.goodsReceivingManage, 'Receive goods against purchase orders at a location'),
  tenant(PERMISSION.supplierInvoicesRead, 'View supplier invoices'),
  tenant(PERMISSION.supplierInvoicesManage, 'Record, edit, post and cancel supplier invoices'),
  tenant(PERMISSION.purchaseReturnsManage, 'Return received goods to suppliers from a location'),
  tenant(PERMISSION.customersRead, 'View customers'),
  tenant(PERMISSION.customersManage, 'Create, edit and deactivate customers'),
  tenant(PERMISSION.posAccess, 'Use the point of sale at a location'),
  tenant(PERMISSION.salesRead, 'View sales, receipts, payments and sales returns at a location'),
  tenant(PERMISSION.salesCreate, 'Post sales at a location'),
  tenant(PERMISSION.salesDiscount, 'Give line and sale discounts at a location'),
  tenant(PERMISSION.salesPaymentsManage, 'Record payments against sales at a location'),
  tenant(PERMISSION.salesReturnsManage, 'Post sales returns and refunds at a location'),
  tenant(PERMISSION.salesCancel, 'Cancel posted sales without returns at a location'),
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
const SUPPLIERS_READ = PERMISSION.suppliersRead;
const PROCUREMENT_READ = PERMISSION.procurementRead;
const GOODS_RECEIVING = PERMISSION.goodsReceivingManage;
/** Selling at the counter: customers, the POS, posting sales and taking payments. */
const COUNTER = [
  PERMISSION.customersRead,
  PERMISSION.customersManage,
  PERMISSION.posAccess,
  PERMISSION.salesRead,
  PERMISSION.salesCreate,
  PERMISSION.salesPaymentsManage,
];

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
      SUPPLIERS_READ,
      PROCUREMENT_READ,
      GOODS_RECEIVING,
      ...COUNTER,
      PERMISSION.salesDiscount,
      PERMISSION.salesReturnsManage,
      PERMISSION.salesCancel,
    ],
  },
  // Catalog changes need the permission company-wide; at one branch it only reads.
  {
    key: 'pharmacist',
    name: 'Pharmacist',
    permissions: [...BASIC, ...CATALOG_EDITOR, STOCK_READ, RECEIVE, ...COUNTER],
  },
  { key: 'cashier', name: 'Cashier', permissions: [...BASIC, STOCK_READ, ...COUNTER] },
  {
    key: 'inventory-manager',
    name: 'Inventory Manager',
    permissions: [
      ...BASIC,
      ...CATALOG_EDITOR,
      COSTS,
      STOCK_READ,
      STOCK_ADJUST,
      TRANSFER,
      RECEIVE,
      SUPPLIERS_READ,
      PROCUREMENT_READ,
      GOODS_RECEIVING,
      PERMISSION.purchaseReturnsManage,
      PERMISSION.salesRead,
      PERMISSION.salesReturnsManage,
    ],
  },
  {
    key: 'procurement-manager',
    name: 'Procurement Manager',
    permissions: [
      ...BASIC,
      COSTS,
      STOCK_READ,
      SUPPLIERS_READ,
      PERMISSION.suppliersManage,
      PROCUREMENT_READ,
      PERMISSION.purchaseOrdersManage,
      GOODS_RECEIVING,
      PERMISSION.supplierInvoicesRead,
      PERMISSION.supplierInvoicesManage,
      PERMISSION.purchaseReturnsManage,
    ],
  },
  {
    key: 'accountant',
    name: 'Accountant',
    permissions: [
      ...BASIC,
      COSTS,
      STOCK_READ,
      SUPPLIERS_READ,
      PROCUREMENT_READ,
      PERMISSION.supplierInvoicesRead,
      PERMISSION.supplierInvoicesManage,
      PERMISSION.customersRead,
      PERMISSION.salesRead,
    ],
  },
  { key: 'marketing-manager', name: 'Marketing Manager', permissions: BASIC },
  { key: 'website-manager', name: 'Website Manager', permissions: BASIC },
];
