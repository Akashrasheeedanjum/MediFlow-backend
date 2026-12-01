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
  platformTenantsRead: 'platform.tenants.read',
  platformTenantsManage: 'platform.tenants.manage',
  platformAuditRead: 'platform.audit.read',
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
  platform(PERMISSION.platformTenantsRead, 'View tenants'),
  platform(PERMISSION.platformTenantsManage, 'Suspend and reactivate tenants'),
  platform(PERMISSION.platformAuditRead, 'View the platform audit log'),
];

const keysOf = (scope: PermissionScope) =>
  PERMISSION_CATALOG.filter((entry) => entry.scope === scope).map(({ key }) => key);

export const TENANT_PERMISSIONS = keysOf('tenant');
export const PLATFORM_PERMISSIONS = keysOf('platform');

export const OWNER_ROLE_KEY = 'tenant-owner';
export const SUPER_ADMIN_ROLE_KEY = 'super-admin';

/** Starting roles copied into each new tenant. After that, the tenant's copy is authoritative. */
export const TENANT_ROLE_TEMPLATES = [
  { key: OWNER_ROLE_KEY, name: 'Tenant Owner', permissions: TENANT_PERMISSIONS },
  { key: 'tenant-admin', name: 'Tenant Admin', permissions: TENANT_PERMISSIONS },
  {
    key: 'manager',
    name: 'Manager',
    permissions: [
      PERMISSION.tenantRead,
      PERMISSION.membersRead,
      PERMISSION.invitationsManage,
      PERMISSION.rolesRead,
    ],
  },
  { key: 'staff', name: 'Staff', permissions: [PERMISSION.tenantRead, PERMISSION.membersRead] },
  { key: 'viewer', name: 'Viewer', permissions: [PERMISSION.tenantRead] },
] as const;
