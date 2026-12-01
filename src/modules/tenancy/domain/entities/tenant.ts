import type { RoleAssignment } from '../../../access-control/domain/entities/membership';

export interface Tenant {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: 'pending' | 'active' | 'suspended';
  /** Contact of the first administrator. Known to the platform. */
  readonly adminEmail: string;
  readonly ownerAssignedAt: Date | null;
  readonly createdAt: Date;
}

export type NewTenant = Pick<Tenant, 'name' | 'slug' | 'status' | 'adminEmail' | 'ownerAssignedAt'>;

export interface Invitation {
  readonly id: string;
  readonly tenantId: string;
  readonly email: string;
  readonly assignments: readonly RoleAssignment[];
  readonly status: 'pending' | 'accepted' | 'revoked';
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

export interface NewInvitation {
  email: string;
  assignments: readonly RoleAssignment[];
  tokenHash: string;
  expiresAt: Date;
  invitedBy: string;
}
