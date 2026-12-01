export interface Tenant {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: 'active' | 'suspended';
  readonly createdAt: Date;
}

export interface Invitation {
  readonly id: string;
  readonly tenantId: string;
  readonly email: string;
  readonly roleIds: readonly string[];
  readonly status: 'pending' | 'accepted' | 'revoked';
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

export interface NewInvitation {
  email: string;
  roleIds: readonly string[];
  tokenHash: string;
  expiresAt: Date;
  invitedBy: string;
}
