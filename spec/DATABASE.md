# Database

MongoDB with Mongoose. All companies share the collections and are separated by `tenantId`.

## Collections

| Collection                 | Belongs to                 | Main fields                                                           | Unique                                    |
| -------------------------- | -------------------------- | --------------------------------------------------------------------- | ----------------------------------------- |
| `users`                    | Everyone                   | email, name, password hash, status, platform roles                    | email                                     |
| `refresh_sessions`         | A user                     | token hash, selected company, expiry                                  |                                           |
| `tenants`                  | Platform                   | name, short name (`slug`), status, admin email, when the owner joined | short name                                |
| `permissions`              | Platform                   | key, scope, description                                               | key                                       |
| `roles`                    | A company, or the platform | key, name, permissions                                                | company + key                             |
| `memberships`              | A company                  | user, assignments (role and location), status                         | company + user                            |
| `locations`                | A company                  | type, code, name, contact, hours, status, custom field values         | company + code                            |
| `employees`                | A company                  | number, name, locations, linked login, status, custom field values    | company + number; company + login         |
| `invitations`              | A company                  | email, assignments, token hash, status, expiry                        | token hash; company + email while pending |
| `platform_settings`        | Platform                   | self-registration, approval                                           | key                                       |
| `company_settings`         | A company                  | currency, time zone, tax included, tax rounding                       | company                                   |
| `tax_classes`              | A company                  | code, name, rate in basis points, status, default                     | company + code; company while default     |
| `document_series`          | A company                  | document type, prefix, digits, counted per location                   | company + type                            |
| `document_counters`        | A company                  | document type, location or none, last number                          | company + type + location                 |
| `custom_field_definitions` | A company                  | entity, key, type, label, rules, options, order, status, default      | company + entity + key                    |
| `custom_field_counters`    | A company                  | entity, number of definitions                                         | company + entity                          |
| `audit_logs`               | A company, or the platform | action, actor, target, request id, IP address                         |                                           |
| `schema_migrations`        | System                     | applied migrations                                                    |                                           |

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
8. Custom field values live on the record in `customFields`, keyed by the field key, never in a collection of their own. Decimals are Decimal128, date-times are dates. Records saved before have no `customFields` and are never rewritten for it.

## Planned

Products, batches, stock movements, suppliers, purchases, sales and orders. Stock is never edited directly: it is the sum of its movements.
