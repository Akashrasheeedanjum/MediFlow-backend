# Status

Last updated: 2026-12-03, after phase 4 (suppliers and purchasing). Phase 3 is complete. Phase 4 is built and tested with focused runs; payments are not part of it, and migration 0010 is not applied anywhere yet.

## Legend

✅ done and tested · 🟡 partly done · ⬜ not started

## Modules

| Module                                | State | Done                                                                                                                                                                                                       | Missing                                                                                |
| ------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Foundation                            | ✅    | Configuration, logging, errors, health, API contract, MongoDB, transactions, migrations                                                                                                                    |                                                                                        |
| Authentication                        | ✅    | Register, login, logout, refresh rotation, sessions, email verification, password reset, CSRF                                                                                                              | Email provider                                                                         |
| Tenant isolation                      | ✅    | Tenant scope, scoped repositories, schema guard, check for stale tabs                                                                                                                                      |                                                                                        |
| Companies                             | 🟡    | Create by platform or by owner, approval, select, invitations, members                                                                                                                                     | Profile, branding, licence, onboarding steps                                           |
| Roles and permissions                 | ✅    | Ten default roles, custom roles, roles per branch, privilege checks, last-owner protection                                                                                                                 | Permissions of later modules                                                           |
| Platform administration               | ✅    | Create a pharmacy and invite its admin, approve, suspend, reactivate, settings, audit log                                                                                                                  |                                                                                        |
| Audit                                 | ✅    | Append-only log per company and for the platform                                                                                                                                                           | Retention rule                                                                         |
| Branches and warehouses               | ✅    | Locations with types, details, hours, status, branch access                                                                                                                                                | Branch isolation of later records                                                      |
| Employees                             | ✅    | Records with or without a login, limited by branch                                                                                                                                                         |                                                                                        |
| Settings core                         | ✅    | Currency and its lock, time zone, tax included or added, rounding, tax classes, document numbers, expiry windows                                                                                           | Branch prices, POS settings                                                            |
| Files, notifications, background jobs | 🟡    | Contracts for mail and file storage                                                                                                                                                                        | Providers, notifications, jobs                                                         |
| Custom fields                         | ✅    | Twelve types, rules, options, order, deactivation, values on employees, locations, products, categories                                                                                                    | Form builder, filters, unique values                                                   |
| Catalog                               | ✅    | Units, categories (3 levels), brands, products with SKU, barcodes, packaging, prices, costs, versions, statuses; bulk import from Excel or CSV                                                             | Images, labels                                                                         |
| Inventory, batches, transfers         | ✅    | Stock ledger, batches, opening stock, location guard, locks (3c); stock views, expiry, reorder levels, movements (3d); adjustments (3e); transfers with in-transit stock (3f); reports and CSV export (3g) | Transfer approval, reservations, counts, PDF/Excel                                     |
| Suppliers, purchasing, receiving      | 🟡    | Suppliers, purchase orders, goods received notes into the stock ledger, supplier invoices checked against receipts, purchase returns (phase 4, [PHASE-4.md](PHASE-4.md))                                   | Payments, opening balances, approvals (no accounts module); migration 0010 not applied |
| POS, sales, customers, returns        | ⬜    |                                                                                                                                                                                                            | Everything                                                                             |
| Promotions, loyalty, online store     | ⬜    |                                                                                                                                                                                                            | Everything                                                                             |
| Dashboard, reports                    | ⬜    |                                                                                                                                                                                                            | Everything                                                                             |

## Who can do what today

| Action                                     | Possible today                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Create a pharmacy                          | Platform Admin. Owners themselves only when self-registration is switched on                                          |
| Assign the first Pharmacy Admin            | Platform Admin, by invitation, until the admin has joined                                                             |
| Add people to a pharmacy                   | Its own members with that permission, never the platform                                                              |
| Suspend, reactivate, approve a pharmacy    | Platform Admin                                                                                                        |
| See a pharmacy's internal data             | Its members only                                                                                                      |
| Create branches, warehouses, employees     | Its members with that permission                                                                                      |
| Change products, categories, brands, units | Members with `catalog.manage` company-wide; everyone with `catalog.read` views them                                   |
| See product costs                          | Members with `catalog.costs.read`; the API leaves costs out for everyone else                                         |
| Post opening stock                         | Members with `inventory.adjust` at that location; `inventory.read` views documents and batches                        |
| View stock, expiry, movements, reports     | Members with `inventory.read`, at their locations; values only with `catalog.costs.read`                              |
| Adjust stock, set reorder levels           | Members with `inventory.adjust` at that location                                                                      |
| Transfer stock                             | `transfers.manage` at the source creates, dispatches, cancels; `transfers.receive` at the destination receives        |
| Suppliers                                  | `suppliers.read` views (branch level); `suppliers.manage` company-wide changes                                        |
| Purchase orders                            | `procurement.read` views; `purchase-orders.manage` at the receiving location changes; costs need `catalog.costs.read` |
| Receive goods, return goods                | `goods-receiving.manage` / `purchase-returns.manage` at the receiving location                                        |
| Supplier invoices                          | `supplier-invoices.read` views; `supplier-invoices.manage` at the location records, posts, cancels                    |
| Become Platform Admin                      | `pnpm admin:create` or `pnpm admin:grant` on the server; never a member of a pharmacy                                 |

Roles in detail: [ROLES.md](ROLES.md).

## Known limitations

- Outside development no email is sent. In development, messages are files in `.mail/`.
- Rate limiting counts in memory, so it is per server instance.
- Reports and bulk imports need an extension of the tenant schema guard, which blocks joins and bulk writes.
- Audit logs are kept forever until a retention rule is decided.
- A required custom field added later makes the next edit of an older record fail until the value is given, also for API clients that do not send `customFields`. Status-only operations are not affected.
- Lists cannot be filtered or sorted by custom fields yet.
- Cookies and HTTPS have not been tested on real domains.
- Product images and label printing are not built (D-33, D-36). Product import creates new products only: it never updates existing ones, imports at most two packaging levels, and never imports stock.
- Product imports run in the background inside the server process. A restart stops a running import; it shows as stopped (or keeps an expired lease) and confirming again resumes it without repeating rows. There is no job queue yet.
- Import previews are kept with their rows; there is no clean-up of old imports yet.
- Stock overviews, low-stock filters and grouped reports compute their sums with an aggregation over the company's balances and keep one entry per location and product in memory. Fine for tens of thousands of balances; very large companies need precomputed totals.
- Stock list filters by product text match at most 2000 products; low and out-of-stock filters at most 5000 location and product pairs. Sorting the stock list by product name is not offered (balances do not hold names).
- CSV exports stop at 50 000 rows. Adjustment and transfer reports page by document, so a page can hold more rows than its size.
- Transfers have no approval step and drafts cannot be edited (cancel and create again). Nothing writes `reserved` yet.
- The base repository's `pageIn` runs its find and count in parallel, which fails as the first operation of a transaction. Only list endpoints use it, outside transactions; do not call it inside one.
- Phase 4: no supplier payments, opening balances or supplier ledger; invoices stay `unpaid`. No approval workflow. Open purchase orders do not block deactivating their location (receiving then fails with `LOCATION_INACTIVE`). Purchase costs never update product costs; the actual cost is kept on GRN lines, batches and movements.
- Product search is a substring match on name, generic name and SKU, without a text index. Fine for thousands of products per company; revisit for much larger catalogs.

## Tests

Last full run (phase 3c): unit 182, integration 409, E2E 232, all passed.

Phases 3d to 3g, focused runs only (2026-12-03), all on a temporary in-memory replica set:

- Unit: all 7 suites, 182 passed (one expectation changed on purpose: buckets now include `inTransit`).
- Integration: new `inventory-3d-3g`, 19 passed. `inventory`, `tenant-isolation`, `database`: 332 tests, all passed after one intended expectation change (two new collections in `database`).
- E2E: new `inventory-3d-3g` (4 tests), plus `inventory`, `api-contract`, `organization` — 57 passed.
- The other integration and E2E suites were not rerun for this phase.

Product import, focused runs only (2026-12-03): new `product-import` integration (13) and E2E (2) suites passed; also `catalog` and `database` integration (58 with the new suite), `catalog`, `inventory-3d-3g` and `product-import` E2E (31), unit (182). One expectation changed on purpose: two new collections in `database`. Migration 0009 is local only.

Phase 4, focused runs only (2026-12-03), on a temporary in-memory replica set: new `procurement` integration (12) and unit (4) suites; reran `database` (11, one intended change: five new collections), `phase-2b`, `inventory`, `catalog` integration (87 with `procurement`) and all unit suites (186). `phase-2b`'s template test was stale since 0008 (it never ran 0008, so `transfers.*` was missing too); it now runs 0008 and 0010. E2E suites, including `api-contract`, were not run. Migration 0010 is local only.

Migrations 0002 to 0008 and the seed have been applied to the development database on Atlas (0008 and its seed on 2026-12-03).
