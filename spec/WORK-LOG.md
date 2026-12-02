# Work Log

Newest first. Add an entry after every task: what, why, files, tests, what is left.

## 2026-12-03: Migration 0007 on Atlas

- Backup first, outside the repositories: `backups/mediflow_dev-before-0007-2026-12-02T20-19-17-903Z.json` (Extended JSON). Roles (24), permissions (22), applied migrations (6), tenants (2), products and the five stock collections (all 0). Read back before migrating.
- `pnpm db:migrate` applied 0007 to `mediflow_dev`.
- Checked afterwards: migrations 0001 to 0007 recorded; `batches`, `stock_balances`, `stock_movements`, `stock_location_guards`, `stock_adjustments` exist with their indexes, every unique one starting with the company; validator on `stock_balances` strict with action error; `inventory.read` and `inventory.adjust` on the starting roles as in the matrix; every role keeps all its earlier permissions; custom roles `manager`, `staff`, `viewer` and both companies unchanged.
- After approval, `pnpm db:seed`: the permission catalog has 24 entries including `inventory.read` and `inventory.adjust`, and both owner roles hold them. Every role still keeps its earlier permissions; custom roles and companies unchanged.

## 2026-12-02: Phase 3c, stock ledger, batches and opening stock

- Mandatory rules R1 to R5 recorded first in [PHASE-3.md](PHASE-3.md). New module `src/modules/inventory`.
- `InventoryLedger` is the only writer of stock: location guards and active check (R3), packaging and stock use recorded on the product (R2, R5), balances changed in a fixed order with conditional decreases, one append-only movement per line. A database validator refuses negative buckets.
- Batches unique per product and number (R1), expiry fixed, cost as amount per base quantity. `tracksBatches` on products, fixed once stock exists (R2). Packaging levels used by stock lock their unit and factor (R5).
- Opening stock: per location, up to 200 lines, whole quantities of a packaging level, batch and expiry, optional cost with the currency lock (R4, unchanged), ADJ numbers, copies of the product in the lines, repeat-safe `clientRequestId`, every invalid line reported at once.
- Location deactivation asks the inventory through `LocationActivity` and is refused with stock (R3). Transfers join this check in 3f.
- Permissions `inventory.read` and `inventory.adjust`, per location. Migration 0007, tested twice on 3b-shaped data. Not applied to Atlas.
- OpenAPI: 92 to 96 operations, none removed. Products return `tracksBatches` and `stockStarted`.
- **Tests:** unit 182 (was 157), integration 409 (was 378), E2E 232 (was 220). Each race has a parallel test: two removals of the last units, first receipts of one batch, tracking change against first stock, factor change against stock, deactivation against stock arriving and leaving, repeated requests.
- **Fault injection** on a separate copy: 27 faults. 25 caught at once. G12 (the ledger's own check of inactive locations) needed a direct ledger test, since the opening service checks first; then caught. G04 (no transient label on a duplicate batch) cannot be caught: MongoDB already reports a key committed after the transaction began as a write conflict, which the driver retries. The label stays as a harmless safeguard; a deterministic test shows the retry happens.
- **Found while testing:** the base repository's `pageIn` cannot be the first operation of a transaction (parallel find and count). No production path does so; recorded in STATUS.
- One existing test changed on purpose: the custom HR role in the organization test needs `inventory.read` to grant the cashier role.
- All runs used temporary databases and copies. Nothing applied to Atlas, no commit.
- **Left:** phase 3d (stock views, expiry, low stock, movements).

## 2026-12-02: Migrations 0005 and 0006 on Atlas

- Approved by the product owner after the review of 3a and 3b.
- Backup first, outside the repositories: `backups/mediflow_dev-before-0005-0006-2026-12-02T14-44-31-336Z.json`, in Extended JSON so ids and dates restore exactly. Contains roles (24), permissions (19), applied migrations (4), tenants (2), company settings (0) and units (0). Read back and checked before migrating.
- `pnpm db:migrate` applied 0005 and 0006 to `mediflow_dev`; `pnpm db:seed` gave the owner roles the catalog permissions.
- Checked afterwards: migrations 0001 to 0006 recorded; `units`, `brands`, `categories`, `products`, `product_codes` exist with their indexes, every unique one starting with the company; 11 starter units for each of the 2 companies; the three catalog permissions in the catalog; starting roles hold the catalog permissions of the matrix; every role keeps all its earlier permissions; the custom roles `manager`, `staff` and `viewer` and both companies are unchanged; no products.
- Phase 3 documentation got the mandatory rules R1 to R5 for phase 3c onwards (PHASE-3, DECISIONS, ROADMAP).

## 2026-12-02: Phase 3a and 3b, catalog

- Architecture approved first (D-01 to D-40): [PHASE-3.md](PHASE-3.md), [DECISIONS.md](DECISIONS.md). New module `src/modules/catalog`.
- **3a.** Company-owned units with a starter set (new companies through the `TenantStarterData` contract, existing ones through migration 0005), categories in up to three levels with moves, cycle and depth checks, brands unique ignoring case, category custom fields. Deactivation refused while active products or subcategories depend on a record. Currency lock and expiry windows in the company settings. Permissions `catalog.read`, `catalog.manage` (company-wide), `catalog.costs.read`.
- **3b.** Products with a hand-entered SKU unique ignoring case, generic name for variants, dosage form, strength, manufacturer, brand, category, base unit, up to 10 packaging levels with whole factors, prices and reference costs in minor units, one barcode per level in a registry that never releases a barcode, tax class, product custom fields, draft/active/inactive, versions (`VERSION_CONFLICT`), bulk status all or nothing, lookup by barcode or SKU, lock of levels used by documents for later phases. Costs are left out of responses without `catalog.costs.read`.
- Races closed by writing the record that others depend on: product activation against unit, brand and category deactivation; child creation and moves against the parent; first price against a currency change. Each has an integration test that runs the two in parallel.
- Custom field entities `product` and `category` turned on. The options list keeps the available ones first, so the custom fields page still opens on Employees.
- Migrations 0005 and 0006, tested twice in a row on Phase 2d-shaped data, with custom roles, renamed units and old settings records left as they were. Not applied to Atlas.
- OpenAPI: 69 to 92 operations, none removed. Settings responses gained `expiryWindows` and `currencyLocked`; `expiryWindows` is optional in requests, so older clients keep working.
- **Tests:** unit 157 (was 112), integration 378 (was 344), E2E 220 (was 195). Existing tests changed only where the change was intended: new collections, available entities, migration order, settings fields, and one custom role in an organization test that needed `catalog.read` to grant cashier rights.
- **Fault injection** on a separate copy with an in-memory database: 28 deliberate faults. 25 were caught at once. Three needed stronger tests: the unique barcode index (the parallel test had been serialised by the currency lock, so it now uses products without amounts), the version filter of the repository (now tested outside a transaction), and `catalog.read` on reads (now tested with a custom role that lacks it). After that, 28 of 28.
- **Found while testing:** activating a product needs its units written as well, or a concurrent unit deactivation could pass; a mongoose validator refused null amounts; listing product and category first in the available entities changed the default page of the custom fields screen.
- All runs used temporary databases. Nothing was applied to Atlas, no seed was run, no Git commit was made.
- **Left:** phase 3c (stock ledger, batches, opening stock, location guard).

## 2026-12-02: Phase 2d, custom fields

- Architecture approved first: [PHASE-2D.md](PHASE-2D.md), decisions in [DECISIONS.md](DECISIONS.md). New module `src/modules/custom-fields`.
- Definitions in `custom_field_definitions`, unique per company, entity and key, also for inactive ones. A counter per entity keeps the limit of 100 under parallel creation. No delete; key, entity and type cannot change.
- Twelve types. Decimals are strings in the API and Decimal128 in the database. Rules per type, options that can be deactivated but not removed, defaults checked like values.
- Values on employees and locations in `customFields`. Merge on update, unknown and inactive keys refused, stored values of inactive fields kept, required fields checked on create and form edits but not on status changes. Old records are read as `{}` and not rewritten.
- Permissions `customFields.read` (all starting roles) and `customFields.manage` (owner, admin). Migration 0004 for existing companies. `DomainError` can carry `details`, so every failing key is reported.
- **Tests:** unit 112, integration 344, E2E 195. New: every type and rule, merge semantics, prototype keys, parallel duplicate keys, the limit under parallel creation, concurrent edits of one record, isolation by repository and schema guard, migration 0004 on old data, access by role and company in E2E.
- **Fault injection** on a separate copy: 31 deliberate faults, all detected; two only after tests were added (a company-wide reader creating fields, and values checked against another entity's fields).
- **Found while testing:** class-transformer gives a validation DTO every declared rule as `undefined`, which the domain first took as rules that had been sent. Fixed in the domain, with a unit test. An organization test's custom role listed "all cashier permissions" and needed `customFields.read` as well; the privilege check was right.
- All runs used copies in a temporary folder and in-memory databases. Nothing was applied to Atlas.
- After approval, migration 0004 and the seed were applied to the development database on Atlas (`mediflow_dev`), with a backup of roles, permissions and applied migrations taken first, outside the repositories. Checked afterwards: both collections and their indexes, the two permissions, read on every starting role, manage on owners and admins only, old custom roles unchanged, no employee or location rewritten.
- **Left:** form builder (phase 7); filters by custom fields.

## 2026-12-02: Phase 2c, settings core

- Architecture: [PHASE-2C.md](PHASE-2C.md). New module `src/modules/settings`.
- Company settings: currency, time zone, tax included or added, rounding per line or per document. Decimal places from an ISO 4217 table, because `Intl` gives 0 for PKR.
- Tax classes with one rate in basis points, one default at most (unique partial index), integer tax calculation.
- Document numbers per type, optionally per branch. The counter runs inside the caller's transaction, so an aborted document leaves no gap. `DocumentNumberService` is ready for POS and purchasing.
- Permissions `settings.read` (all starting roles) and `settings.manage` (owner, admin). Migration 0003 for existing companies. Base repository got a scoped `$inc`.
- **Tests:** unit 51, integration 275, E2E 156. New: tax math, number format, counter under 12 parallel transactions, rollback without gap, migration 0003, isolation of all four new collections (repositories and schema guard), access by role and by company in E2E. No fault-injection run this time.
- **Found while testing:** an E2E test built a custom role with "all cashier permissions"; it needed `settings.read` too. The privilege check was right.
- Migration 0003 and the seed applied to the development database on Atlas. Checked afterwards: four new collections, `settings.read` on all starting roles, `settings.manage` on all owners.
- **Left:** lock the currency once documents exist (phase 5).

## 2026-12-02: Phase 2b finished

- Employees can be filtered by one permitted location, for the branch selector.
- Migration 0002, seed and the first Platform Admin on the development database. A backup was taken outside of the repository.
- **Tests:** unit 35, integration 169, E2E 131. Four deliberate faults in the new filter were detected, one only after a test was sharpened.
- All development and fault tests ran on copies, because the developer's servers were running.

## 2026-12-02: Phase 2b, backend

- Architecture written first: [PHASE-2B.md](PHASE-2B.md).
- Platform settings, creating a pharmacy with an invited admin, approval. Platform and company accounts are separated in six places.
- Ten roles, roles per branch, locations, employees, mail links, file storage contract, migration 0002, `admin:create`.
- **Tests:** unit 35, integration 168, E2E 130. 31 deliberate faults in security controls were all detected. Upgrade from the previous version tested with real processes.
- **Found while testing:** the E2E setup of the frontend called the CLI synchronously, which stopped the test database. This also explains a slow seed seen earlier.
- **Incident:** the developer's backend ran in watch mode while security controls were broken on purpose for tests, so it reloaded that code. The database was checked afterwards: nothing had changed. Such tests now run on a copy.
- **Left:** company screens, applying migration 0002 to Atlas.

## 2026-12-01: Specification folder

- Split the status file into topics, in both projects.
- No code changed.

## 2026-12-01: Phase 2a (frontend only)

- No backend change. Regression run: unit 25, integration 113, E2E 80, all passed.

## 2026-12-01: Product and design analysis

- Read the requirements and all 18 mockup pages. Seven documents in `docs/`. No code changed.

## 2026-12-01: Stale tab protection

- **Problem:** browser tabs share cookies, so a tab showing company A could write to company B after a switch in another tab. The README had wrongly said that this was impossible.
- **Change:** `x-expected-tenant` is compared with the selected company. Files: `access.guard.ts`, `bootstrap.ts`, README, tests.
- **Tests:** two new tests failed before the change and pass after it.

## 2026-12-01: MongoDB Atlas connected

- Migration and seed applied to the development database. Connection, a read transaction, health and Swagger checked.

## 2026-12-01: Phase 1, foundation

- Configuration, logging, errors, health, API contract.
- Database module, eight collections, migrations, scoped repositories.
- Authentication, sessions, CSRF, email verification, password reset.
- Companies, members, invitations, roles, platform administration, audit.
- **Tests:** unit 25, integration 113, E2E 78. Breaking 20 security controls on purpose made tests fail every time.

## 2026-12-01: Project structure

- Empty NestJS project with layers, tests, lint and formatting.
