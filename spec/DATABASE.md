# Database

MongoDB with Mongoose. All companies share the collections and are separated by `tenantId`.

## Collections

| Collection                 | Belongs to                 | Main fields                                                                                                                                                    | Unique                                                                        |
| -------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `users`                    | Everyone                   | email, name, password hash, status, platform roles                                                                                                             | email                                                                         |
| `refresh_sessions`         | A user                     | token hash, selected company, expiry                                                                                                                           |                                                                               |
| `tenants`                  | Platform                   | name, short name (`slug`), status, admin email, when the owner joined                                                                                          | short name                                                                    |
| `permissions`              | Platform                   | key, scope, description                                                                                                                                        | key                                                                           |
| `roles`                    | A company, or the platform | key, name, permissions                                                                                                                                         | company + key                                                                 |
| `memberships`              | A company                  | user, assignments (role and location), status                                                                                                                  | company + user                                                                |
| `locations`                | A company                  | type, code, name, contact, hours, status, custom field values                                                                                                  | company + code                                                                |
| `employees`                | A company                  | number, name, locations, linked login, status, custom field values                                                                                             | company + number; company + login                                             |
| `invitations`              | A company                  | email, assignments, token hash, status, expiry                                                                                                                 | token hash; company + email while pending                                     |
| `platform_settings`        | Platform                   | self-registration, approval                                                                                                                                    | key                                                                           |
| `company_settings`         | A company                  | currency and its lock, time zone, tax included, tax rounding, expiry windows                                                                                   | company                                                                       |
| `tax_classes`              | A company                  | code, name, rate in basis points, status, default                                                                                                              | company + code; company while default                                         |
| `document_series`          | A company                  | document type, prefix, digits, counted per location                                                                                                            | company + type                                                                |
| `document_counters`        | A company                  | document type, location or none, last number                                                                                                                   | company + type + location                                                     |
| `custom_field_definitions` | A company                  | entity, key, type, label, rules, options, order, status, default                                                                                               | company + entity + key                                                        |
| `custom_field_counters`    | A company                  | entity, number of definitions                                                                                                                                  | company + entity                                                              |
| `units`                    | A company                  | code, name, status                                                                                                                                             | company + code                                                                |
| `categories`               | A company                  | name, parent, ancestors, depth (1 to 3), status, custom field values                                                                                           | company + parent + name (ignoring case)                                       |
| `brands`                   | A company                  | name, status                                                                                                                                                   | company + name (ignoring case)                                                |
| `products`                 | A company                  | SKU, names, references, packaging levels with prices and costs, currency, status, version, custom field values                                                 | company + SKU (ignoring case)                                                 |
| `product_imports`          | A company                  | file name and type, status, totals, problem counters, columns, user, dates, lease                                                                              |                                                                               |
| `product_import_rows`      | A company                  | import, row number, status, values as read, problems, product                                                                                                  | company + import + row number                                                 |
| `product_codes`            | A company                  | barcode, product, packaging level. Never deleted                                                                                                               | company + barcode                                                             |
| `batches`                  | A company                  | product, batch number, expiry, manufacturing date, cost per base quantity                                                                                      | company + product + batch number (R1)                                         |
| `stock_balances`           | A company                  | location, product, batch, expiry, available, reserved, damaged, in transit (3f). Validator: no bucket below zero                                               | company + location + product + batch                                          |
| `stock_movements`          | A company                  | kind, location, product, batch, change, balance after, entered quantity, cost, document, actor. Append-only                                                    |                                                                               |
| `stock_location_guards`    | A company                  | location, version. Written by stock writes and deactivations (R3)                                                                                              | company + location                                                            |
| `stock_adjustments`        | A company                  | number, location, kind (opening, adjustment), reason, lines with copies and direction, note, request id                                                        | company + number; company + request id                                        |
| `stock_transfers`          | A company                  | number, status, source, destination, lines (dispatched, received, returned), receipts, history, version. Never deleted                                         | company + number; company + request id                                        |
| `stock_reorder_levels`     | A company                  | location, product, reorder level in base units                                                                                                                 | company + location + product                                                  |
| `audit_logs`               | A company, or the platform | action, actor, target, request id, IP address                                                                                                                  |                                                                               |
| `suppliers`                | A company                  | code, name, contacts, tax number, payment terms, status, version                                                                                               | company + code                                                                |
| `purchase_orders`          | A company                  | number, supplier snapshot, location, dates, lines with snapshots and costs, received, status, history, version                                                 | company + number; company + `clientRequestId`                                 |
| `goods_receipts`           | A company                  | number, order, location, lines with batch, cost, value, invoiced, returned, version                                                                            | company + number; company + `clientRequestId`                                 |
| `supplier_invoices`        | A company                  | supplier invoice number, order, receipt lines, amounts, tax, discount, status, paid (0), version                                                               | company + supplier + `activeKey` (not cancelled); company + `clientRequestId` |
| `purchase_returns`         | A company                  | number, receipt, location, reason, note, lines with batch and cost                                                                                             | company + number; company + `clientRequestId`                                 |
| `customers`                | A company                  | code, name, phone, email, address, city, tax number, notes, status, version                                                                                    | company + code                                                                |
| `sales`                    | A company                  | number, location and customer snapshots, lines with product, batch, price, tax and cost snapshots, totals, payments, returned, status, payment status, version | company + number; company + `clientRequestId`                                 |
| `sale_returns`             | A company                  | number, sale, location, customer snapshot, reason, lines with batch, condition and value, refund                                                               | company + number; company + `clientRequestId`                                 |
| `schema_migrations`        | System                     | applied migrations                                                                                                                                             |                                                                               |

Migration 0010 (phase 4) creates the five procurement collections and their indexes and grants the procurement permissions to starting roles. It is idempotent and has not been applied to any shared database.

Migration 0011 (phase 5) creates `customers`, `sales` and `sale_returns` with their indexes and grants the sales permissions to starting roles. It is idempotent and has not been applied to any shared database.

```text
users ──< memberships >── tenants
              │
              └── roles ── permissions
users ──< refresh_sessions
tenants ──< invitations
tenants ──< audit_logs

categories ──< categories (parent, at most 3 levels)
products >── categories, brands, units, tax_classes (by id)
products ──< product_codes (one per barcode)
products ──< batches ──< stock_balances >── locations
stock_movements ── one per line of a stock document, never changed
stock_transfers >── locations (source and destination)

suppliers ──< purchase_orders ──< goods_receipts ──< purchase_returns
purchase_orders ──< supplier_invoices >── goods_receipts (by line)
goods_receipts, purchase_returns ── stock_movements (purchase-receipt, purchase-return)

customers ──< sales ──< sale_returns
sales, sale_returns ── stock_movements (sale, sale-cancel, sale-return)
```

## Rules

1. Every company-owned collection has `tenantId`, and its unique indexes start with it. Exceptions: secret tokens.
2. Company data is reached only through `TenantScopedRepository`, with a verified scope.
3. The `tenantOwned` schema plugin rejects queries without an exact company.
4. Changes to the schema or indexes are migrations. Never edit one that has been applied.
5. Passwords and tokens are stored as hashes only.
6. Audit entries cannot be changed or deleted.
7. Operations that change several records run in one transaction.
8. Records that others depend on (units, brands, categories, the company settings) are written by every save that relies on them being active or unchanged, so that it conflicts with a concurrent deactivation or currency change. See PHASE-3.
9. Amounts are integers in the smallest unit of the company currency; quantities are whole base units.
10. Custom field values live on the record in `customFields`, keyed by the field key, never in a collection of their own. Decimals are Decimal128, date-times are dates. Records saved before have no `customFields` and are never rewritten for it.

## Planned

Online orders (phase 6). Supplier payments and balances wait for an accounts module. Stock is never edited directly: it is the sum of its movements.
