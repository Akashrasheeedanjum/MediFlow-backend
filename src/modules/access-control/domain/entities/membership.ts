export interface Membership {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly roleIds: readonly string[];
  readonly status: 'active' | 'revoked';
  readonly createdAt: Date;
}
