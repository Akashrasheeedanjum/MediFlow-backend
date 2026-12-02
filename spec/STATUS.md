# Status

Last updated: 2026-12-02, after phase 3c.

## Legend

✅ done and tested · 🟡 partly done · ⬜ not started

## Modules

| Module                                | State | Done                                                                                                             | Missing                                                 |
| ------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Foundation                            | ✅    | Configuration, logging, errors, health, API contract, MongoDB, transactions, migrations                          |                                                         |
| Authentication                        | ✅    | Register, login, logout, refresh rotation, sessions, email verification, password reset, CSRF                    | Email provider                                          |
| Tenant isolation                      | ✅    | Tenant scope, scoped repositories, schema guard, check for stale tabs                                            |                                                         |
| Companies                             | 🟡    | Create by platform or by owner, approval, select, invitations, members                                           | Profile, branding, licence, onboarding steps            |
| Roles and permissions                 | ✅    | Ten default roles, custom roles, roles per branch, privilege checks, last-owner protection                       | Permissions of later modules                            |
| Platform administration               | ✅    | Create a pharmacy and invite its admin, approve, suspend, reactivate, settings, audit log                        |                                                         |
| Audit                                 | ✅    | Append-only log per company and for the platform                                                                 | Retention rule                                          |
| Branches and warehouses               | ✅    | Locations with types, details, hours, status, branch access                                                      | Branch isolation of later records                       |
| Employees                             | ✅    | Records with or without a login, limited by branch                                                               |                                                         |
| Settings core                         | ✅    | Currency and its lock, time zone, tax included or added, rounding, tax classes, document numbers, expiry windows | Branch prices, POS settings                             |
| Files, notifications, background jobs | 🟡    | Contracts for mail and file storage                                                                              | Providers, notifications, jobs                          |
| Custom fields                         | ✅    | Twelve types, rules, options, order, deactivation, values on employees, locations, products, categories          | Form builder, filters, unique values                    |
| Catalog                               | ✅    | Units, categories (3 levels), brands, products with SKU, barcodes, packaging, prices, costs, versions, statuses  | Images, import, labels                                  |
| Inventory, batches, transfers         | 🟡    | Stock ledger, batches, opening stock, location guard, batch tracking and packaging locks (3c)                    | Stock views, adjustments, transfers, reports (3d to 3g) |
| Suppliers, purchasing, receiving      | ⬜    |                                                                                                                  | Everything                                              |
| POS, sales, customers, returns        | ⬜    |                                                                                                                  | Everything                                              |
| Promotions, loyalty, online store     | ⬜    |                                                                                                                  | Everything                                              |
| Dashboard, reports                    | ⬜    |                                                                                                                  | Everything                                              |

## Who can do what today

| Action                                     | Possible today                                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Create a pharmacy                          | Platform Admin. Owners themselves only when self-registration is switched on                   |
| Assign the first Pharmacy Admin            | Platform Admin, by invitation, until the admin has joined                                      |
| Add people to a pharmacy                   | Its own members with that permission, never the platform                                       |
| Suspend, reactivate, approve a pharmacy    | Platform Admin                                                                                 |
| See a pharmacy's internal data             | Its members only                                                                               |
| Create branches, warehouses, employees     | Its members with that permission                                                               |
| Change products, categories, brands, units | Members with `catalog.manage` company-wide; everyone with `catalog.read` views them            |
| See product costs                          | Members with `catalog.costs.read`; the API leaves costs out for everyone else                  |
| Post opening stock                         | Members with `inventory.adjust` at that location; `inventory.read` views documents and batches |
| Become Platform Admin                      | `pnpm admin:create` or `pnpm admin:grant` on the server; never a member of a pharmacy          |

Roles in detail: [ROLES.md](ROLES.md).

## Known limitations

- Outside development no email is sent. In development, messages are files in `.mail/`.
- Rate limiting counts in memory, so it is per server instance.
- Reports and bulk imports need an extension of the tenant schema guard, which blocks joins and bulk writes.
- Audit logs are kept forever until a retention rule is decided.
- A required custom field added later makes the next edit of an older record fail until the value is given, also for API clients that do not send `customFields`. Status-only operations are not affected.
- Lists cannot be filtered or sorted by custom fields yet.
- Cookies and HTTPS have not been tested on real domains.
- Product images, CSV import and label printing are not built (D-33, D-35, D-36).
- Stock can be posted but not yet viewed as balances, expiry lists or movement history (phase 3d).
- The base repository's `pageIn` runs its find and count in parallel, which fails as the first operation of a transaction. Only list endpoints use it, outside transactions; do not call it inside one.
- Product search is a substring match on name, generic name and SKU, without a text index. Fine for thousands of products per company; revisit for much larger catalogs.

## Tests

Last run: unit 182, integration 409, E2E 232, all passed. They use a temporary local database. Migrations 0002 to 0007 and the seed have been applied to the development database on Atlas.
