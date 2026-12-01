export interface Role {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly permissions: readonly string[];
}

export interface RoleInput {
  key: string;
  name: string;
  permissions: readonly string[];
}
