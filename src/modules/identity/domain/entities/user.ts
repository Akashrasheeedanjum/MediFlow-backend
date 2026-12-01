export interface User {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly status: 'active' | 'disabled';
  readonly emailVerified: boolean;
  readonly platformRoleIds: readonly string[];
}

export interface NewUser {
  email: string;
  displayName: string;
  passwordHash: string;
  /** Only when the address has been proven already. */
  emailVerified?: boolean;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
