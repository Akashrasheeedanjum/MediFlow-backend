# Database

MongoDB with Mongoose. All companies share the collections and are separated by `tenantId`.

## Collections

| Collection          | Belongs to                 | Main fields                                        | Unique                                    |
| ------------------- | -------------------------- | -------------------------------------------------- | ----------------------------------------- |
| `users`             | Everyone                   | email, name, password hash, status, platform roles | email                                     |
| `refresh_sessions`  | A user                     | token hash, selected company, expiry               |                                           |
| `tenants`           | Platform                   | name, short name (`slug`), status                  | short name                                |
| `permissions`       | Platform                   | key, scope, description                            | key                                       |
| `roles`             | A company, or the platform | key, name, permissions                             | company + key                             |
| `memberships`       | A company                  | user, roles, status                                | company + user                            |
| `invitations`       | A company                  | email, roles, token hash, status, expiry           | token hash; company + email while pending |
| `audit_logs`        | A company, or the platform | action, actor, target, request id, IP address      |                                           |
| `schema_migrations` | System                     | applied migrations                                 |                                           |

```text
users ──< memberships >── tenants
              │
              └── roles ── permissions
users ──< refresh_sessions
tenants ──< invitations
tenants ──< audit_logs
```

## Rules

1. Every company-owned collection has `tenantId`, and its unique indexes start with it. Exceptions: secret tokens.
2. Company data is reached only through `TenantScopedRepository`, with a verified scope.
3. The `tenantOwned` schema plugin rejects queries without an exact company.
4. Changes to the schema or indexes are migrations. Never edit one that has been applied.
5. Passwords and tokens are stored as hashes only.
6. Audit entries cannot be changed or deleted.
7. Operations that change several records run in one transaction.

## Planned

Branches, warehouses, employees (2b), then settings, products, batches, stock movements, suppliers, purchases, sales and orders. Stock is never edited directly: it is the sum of its movements.
