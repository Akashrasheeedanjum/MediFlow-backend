import type { Role } from './role';

/** No location means the whole company. */
export interface RoleAssignment {
  readonly roleId: string;
  readonly locationId: string | null;
}

/** An assignment with its role looked up and its location checked. */
export interface Grant {
  readonly role: Role;
  readonly locationId: string | null;
}

export interface Membership {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly assignments: readonly RoleAssignment[];
  readonly status: 'active' | 'revoked';
  readonly createdAt: Date;
}
