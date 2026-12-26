# Work Log

Newest first. Add an entry after every task: what, why, files, tests, what is left.

## 2026-12-24: Faster sale preview

- **Why:** the register asks for `/sales/preview` after every change. It read settings, location, products, batches and tax classes one after another, then one stock balance per line, one after another.
- **Changed:** `SaleService.preview` reads settings and location together, and `build(…, { parallel: true })` reads products, batches and tax classes together and all balances together. `post` keeps reading one after another, because it runs inside a MongoDB transaction, which must not run operations concurrently. Results and checks are unchanged.
- **Tests:** unit 238, integration 464, e2e 238 of 239 (the same `organization.e2e-spec.ts` failure as before this change).

## 2026-12-23: Fewer database round trips per request

- **Why:** each authenticated request read session and user, then membership, then tenant, then roles, then active locations, one after the other: up to five sequential database round trips before the handler ran, which is slow when the database is in another region.
- **Changed:** `TenantAccessService.resolve` reads membership and tenant together, then roles and active locations together (two round trips instead of four; it also checks that the membership belongs to the asked tenant). `AuthenticationService.authenticate` starts `resolve` together with the session and user reads, using the token's user and tenant, and uses the result only after the same checks as before (same session, same tenant, not a platform user); otherwise it is discarded. Revocation still takes effect at once: nothing is cached.
- **Tests:** unit 238, integration 464 passed; e2e 238 of 239. The failing one, `organization.e2e-spec.ts` "cannot be widened by someone who holds a role only locally" (gets `PRIVILEGE_EXCEEDED`), fails the same way without this change.
- **Left:** fix or update that test. Hosting: see the frontend work log of the same day (region, sleeping free instance).

## 2026-12-03: Email delivery through Resend, behind a replaceable provider adapter

- **Found:** business code already depended only on the `Mailer` contract (`AccountService`: verification, reset, already-registered; `InvitationService`; `TenantProvisioningService`: platform-created pharmacy admin; `create-admin` uses forgot-password). Only a development file writer and an "unconfigured" stub existed. Frontend routes `/verify-email`, `/reset-password`, `/invitations/accept`, `/login` already exist; no frontend change.
- **Built:** `EmailService` (implements `Mailer`: templates, link, reference id, sanitized logs, `EmailDeliveryError`), `EmailProvider` contract, adapters `ResendEmailProvider` (official `resend` SDK 6.41, only importer), `FileEmailProvider` (development), `DisabledEmailProvider` (test), `email-provider.factory.ts` (single EMAIL_PROVIDER switch), branded HTML + plain-text templates, `email.config.ts`. Env: `EMAIL_PROVIDER` (required in production, `resend` only), `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`. `MailMessage` gained optional `expiresAt` (display only); the three services pass the expiry they already store. Tokens, TTLs, responses and error handling unchanged.
- **Docs:** new [EMAIL.md](EMAIL.md); README, `.env.example`, PRODUCTION-DEPLOYMENT, PRODUCTION-CHECKLIST (B1 now manual setup), STATUS, DECISIONS, STRUCTURE.
- **Tests (no real email sent, temporary in-memory databases):** see the final report of this task; unit `email.spec.ts` (fake Resend SDK) and `env.schema.spec.ts` (production fixture now sets the email variables); E2E `auth`, `tenancy`, `platform` with expiry assertions.
- **Left (manual):** verify a sending domain in Resend (DNS), create a sending-only key, set the variables on the host, send one authorized test of each email. Production delivery is **not verified**.

## 2026-12-03: Phase 8, production readiness and deployment hardening

- **Review (no defect found):** argon2 hashing with decoy hash, refresh rotation with reuse detection, session/user/membership re-read on every request, logout and password reset revoke sessions, CSRF on every unsafe request, deny-by-default access guard, platform users never get a tenant, `TenantScope` WeakSet proof, schema guard on every tenant-owned model (checked all `*.schemas.ts`), location scope in every inventory, procurement and sales service, escaped and length-capped regex search, `strictQuery: 'throw'`, whitelist validation, 100 kB JSON and 5 MB upload limits, redacting logger, migrations-only indexes, no destructive operation at start-up.
- **Changed:** `env.schema.ts` (production requires `TRUST_PROXY_HOPS`; refuses dev/test database names), `app.module.ts` + `access.decorators.ts` (`expensive` throttler, `@ExpensiveRateLimited()`), `stock.controllers.ts` and `product-import.controller.ts` (decorator on export/import routes), `bootstrap.ts` (`Cache-Control: no-store`), `main.ts` (fatal handlers, `abortOnError: false`), `logging.module.ts` (health probes not auto-logged), `.env.example`, README.
- **New docs:** `PRODUCTION-DEPLOYMENT.md`, `PRODUCTION-CHECKLIST.md`, `BACKUP-AND-RECOVERY.md`.
- **Tests (all on temporary in-memory replica sets; no real database touched, no migration or seed run):** `pnpm typecheck` clean; ESLint and Prettier clean on changed files; `pnpm build` OK; unit 9 suites / 200 passed (new: production env rules, health-probe filter; one intended change: the production env fixture now sets `TRUST_PROXY_HOPS`); integration `tenant-isolation`, `inventory`, `inventory-3d-3g`, `procurement`, `sales` 363 passed; E2E `auth`, `tenancy`, `inventory`, `inventory-3d-3g`, `product-import`, `api-contract` 98 passed (OpenAPI unchanged). Manual: built `dist/main` with `NODE_ENV=production`, no `TRUST_PROXY_HOPS` and a `_dev` database exits 1 with `Invalid environment configuration: MONGODB_URI (string.pattern.invert.base), TRUST_PROXY_HOPS (any.required)` and a `fatal` JSON line, before any connection.
- **Left (manual):** email provider (blocker), domains, hosting, production cluster and backups, secrets, monitoring hookup. See PRODUCTION-CHECKLIST.

## 2026-12-03: Typecheck fix in the sales integration test

- `pnpm typecheck` failed with TS2307 at `test/integration/sales.int-spec.ts:529`: a dynamic `import('../../src/modules/sales/application/sale-return.service')` without extension. With `module: nodenext` and CommonJS files, static imports become `require` (extension optional) but `import()` stays an ES import, which needs one. The file already imported the module statically, so `checkReturnLines` is now imported there and the dynamic import is gone. Test unchanged otherwise.
- **Tests:** `pnpm typecheck` clean; `sales` integration 11 passed; ESLint and Prettier clean.

## 2026-12-03: Activation of migrations 0009 to 0011 on Atlas, and essential verification

- Preflight: `.env` points at `mediflow_dev` (Atlas replica set, `NODE_ENV=development`). Ledger had 0001 to 0008. 0008 checked against the database (collections, tenant-leading unique indexes, `stock_balances` validator, role grants): consistent. 0009, 0010, 0011: no ledger record, none of their collections, no role holding their permissions, so cleanly pending. `dist` was stale (no 0009 to 0011) and was rebuilt with `nest build`.
- Full backup first with `mongodump` (URI passed in a temporary config file, deleted afterwards): `backups/mediflow_dev-before-activation-2026-12-03-21-49-18/`. 30 collections, 133 documents, 101 index definitions, collection options (the `stock_balances` validator). Every collection's document count compared with `bsondump` against the live count: equal.
- `pnpm db:migrate` applied `0009-product-import`, `0010-phase-4`, `0011-phase-5` in that order. Checked afterwards: ledger records; ten new collections (`product_imports`, `product_import_rows`, `suppliers`, `purchase_orders`, `goods_receipts`, `supplier_invoices`, `purchase_returns`, `customers`, `sales`, `sale_returns`), every index but `_id` starting with `tenantId`, unique numbers and partial unique `clientRequestId`; no validators expected; no existing document count changed; 24 roles before and after, none lost a permission or was renamed; custom roles (`manager`, `staff`, `viewer`) and the platform role untouched.
- `pnpm db:seed` ("up to date"): catalog 26 to 43 entries, exactly the code's list, none removed; seed changed no role. All 20 starting roles of both companies equal their templates in `permission-catalog.ts` (owner and admin 39, branch manager 24, inventory manager 17, procurement manager 15, pharmacist 14, accountant 13, cashier 12, marketing and website 5). No company role holds a platform permission; Platform Super Admin holds only the four platform permissions.
- **Tests (essential only, temporary in-memory databases):** integration `inventory`, `inventory-3d-3g`, `procurement`, `sales`, `tenant-isolation` (363 passed); E2E `auth`, `tenancy`, `inventory`, `inventory-3d-3g`, `api-contract` (96 passed). OpenAPI generated in a scratch folder: identical to `docs/api/openapi.json` and to the frontend's contract (122 paths).
- **Found:** `pnpm typecheck` fails on `test/integration/sales.int-spec.ts:529` (TS2307 on a dynamic `import()` without extension); Jest resolves it and the suite passes. Fixed in the entry above. No procurement or sales E2E suite exists in this repository.
- No code, `.env` or commit changes.

## 2026-12-03: Phase 5, POS and sales

- New module `src/modules/sales`, details in [PHASE-5.md](PHASE-5.md): customers (CRUD, search, pages, deactivate, never deleted; inactive refused for new sales; snapshots on documents); POS search, barcode or SKU lookup and FEFO batches per branch; sales with server-side pricing (tax included or added, line or document rounding, line and sale discounts with `sales.discount`), snapshots, immutable once posted, idempotent by `clientRequestId`, stock taken only through `InventoryLedger.apply('sale')` in the same transaction; payments (cash, card, bank transfer, other; several, partial, later; never above what is owed); sales returns (same batch, quantity limits, resellable to `available`, damaged to `damaged`, expired only as damaged, proportional values, refund limits, `sale-return`); cancellation with reason and refund (`sale-cancel`, not after returns); sales list, daily summary and payment summary.
- Nine permissions and starting-role grants (see [ROLES.md](ROLES.md)). Three movement kinds `sale`, `sale-return`, `sale-cancel`. Document series SAL and SRT were already there. `BatchService.findByIds` added.
- Migration 0011 (three collections, indexes, grants by role key with `$addToSet`; custom roles untouched). Not applied to Atlas; seed not run.
- OpenAPI: 144 to 162 operations, none removed.
- **Tests (focused):** `test/unit/sales.spec.ts` (6) and `test/integration/sales.int-spec.ts` (11), all passed. Reran `database` (one intended change: three new collections) and `phase-2b` (template test now also runs 0011): passed.
- Checks: typecheck, ESLint and Prettier on changed files, `nest build`, `openapi:export`. All runs on temporary in-memory databases; no Atlas, no seed, no `.env` change, no commit.
- **Left:** apply 0011 to development; run E2E and `api-contract`; configurable return policy text; payment gateways and accounts later.

## 2026-12-03: Phase 4, suppliers and purchasing

- New module `src/modules/procurement`, details in [PHASE-4.md](PHASE-4.md): suppliers (CRUD, search, pages, deactivate, delete only without orders, purchase history); purchase orders (draft, submit, partially and fully received, cancel; line snapshots; exact minor-unit amounts; levels locked on submit); goods received notes (partial and several per order, ordered or base level, batches and expiry, over-receipt refused, stock added only through `InventoryLedger.apply('purchase-receipt')` in the same transaction, idempotent, version-filtered order update); supplier invoices (draft, post, cancel; quantities checked against received minus invoiced; number unique per supplier while not cancelled; due date from payment terms); purchase returns (from a GRN, same batch, `InventoryLedger.apply('purchase-return')`, refused without stock).
- Costs left out of every response without `catalog.costs.read`; creating orders and invoices needs it. Product prices and costs are never changed by purchasing.
- Eight permissions and starting-role grants (see [ROLES.md](ROLES.md)). Two movement kinds `purchase-receipt`, `purchase-return`. Document series PO, GRN, PRT were already there.
- Migration 0010 (five collections, indexes, grants by role key with `$addToSet`; custom roles untouched). Not applied to Atlas; seed not run.
- OpenAPI: 120 to 144 operations, none removed.
- **Tests (focused):** `test/integration/procurement.int-spec.ts` (12: supplier isolation between companies, delete and deactivate, order amounts, edit and submit, purchasable and cost checks, partial then complete receipt with ledger movements and balances, repeated and parallel receipts, batch rules, receiving permission, return quantity and stock with `INSUFFICIENT_STOCK`, invoices with unique number and cancel, cost stripping, migration idempotency) and `test/unit/procurement.spec.ts` (4). Reran `database` (one intended change: five new collections), `phase-2b`, `inventory`, `catalog` integration and all unit suites: all passed.
- **Found while testing:** service methods that threw before their first `await` escaped the transaction runner's error mapping; they are `async` now. `phase-2b`'s "agrees with the templates" test had been stale since migration 0008 (it did not run 0008); it now runs 0008 and 0010.
- Checks: typecheck, ESLint and Prettier on changed files, `nest build`, `openapi:export`. All runs on temporary in-memory databases; no Atlas, no seed, no `.env` change, no commit.
- **Left:** apply 0010 and the seed to development; run E2E and `api-contract`; supplier payments and balances (accounts module); approvals; bulk import.

## 2026-12-03: Product bulk import (Excel and CSV)

- Upload, preview, confirm, result for product master data, details in [PHASE-3.md](PHASE-3.md) (Product import). Template per company with instructions and reference lists; up to 5 000 rows and 5 MB; every row checked by the catalog's own rules before anything is created; existing SKUs and barcodes, and duplicates within the file, rejected; references matched by name, never created; exact decimal prices; custom fields; costs only with `catalog.costs.read`.
- Import after confirmation only, claimed by one conditional write (repeat-safe), in chunks of 50 in the background; each product created by `ProductService.create` with its row marked in the same transaction, so nothing is imported twice and a stopped import can be resumed. Rows refused while importing are reported as failed. Audit entries for upload, confirmation, completion and every product.
- XLSX reader and writer and a CSV reader in `src/common/spreadsheet`, without a new dependency: bounded ZIP inflation, no DTD or entity processing, formulas never evaluated. Error report CSV defuses formulas. The inventory CSV writer now uses the same code (no behaviour change).
- Small additions to existing code: `ProductService.create` takes an optional callback run in its transaction; `ProductRepository.existingSkuKeys`, `ProductCodeRepository.existingCodes`; `CustomFieldValuesService.definitions` and `check`; `TenantScopedRepository.insertManyIn`. Existing product behaviour unchanged.
- Migration 0009 (two collections with indexes, no permission change). Not applied to Atlas.
- OpenAPI: 113 to 120 operations, none removed.
- **Tests (focused):** `test/integration/product-import.int-spec.ts` (13: valid Excel, valid CSV with semicolons and BOM, missing fields and columns, duplicate SKUs in file and database with the existing product unchanged, duplicate barcodes, unmatched brand, category and unit not created, exact decimals, tenant isolation, permissions and costs, parallel confirmation imports once, rows failing at import time reported, formulas defused in the error report, wrong types, DOCTYPE, zip bomb and 5 001 rows refused) and `test/e2e/product-import.e2e-spec.ts` (2: HTTP flow with multipart upload, other company, cashier and platform admin refused, error CSV; unsupported and oversized files). Rerun: `catalog` and `database` integration, `catalog` and `inventory-3d-3g` E2E, unit. All passed.
- **Found while testing:** mongoose reserves the path `errors`, so rows store their problems as `problems`; literal byte order marks had slipped into three sources (now the `BOM` constant).
- Checks: typecheck, ESLint and Prettier on changed files, `nest build`, `openapi:export`. All runs on temporary in-memory databases; no Atlas, no seed, no `.env` change, no commit.
- **Left:** updating existing products by import, more packaging levels, stock and batch import (a separate inventory import), a job queue for imports, clean-up of old previews.

## 2026-12-03: Migration 0008 on Atlas

- Backup first, outside the repositories: `backups/mediflow_dev-before-0008-2026-12-02T21-40-17-211Z.json` (Extended JSON). Roles (24), permissions (24), applied migrations (7), tenants (2), products and the five stock collections (all 0), with the collection options (the `stock_balances` validator) and the indexes of those collections. Read back and counts compared before migrating.
- `pnpm db:migrate` applied 0008 to `mediflow_dev`.
- Checked afterwards, against the backup: migrations 0001 to 0008 recorded; `stock_transfers` and `stock_reorder_levels` exist with their indexes, every unique one starting with the company; new indexes on balances, movements and stock documents; validator on `stock_balances` strict with action error, `inTransit` minimum 0. Of 24 roles, only Company Admin, Branch Manager and Inventory Manager gained `transfers.manage` and `transfers.receive`, and Pharmacist `transfers.receive`, in both companies; no role lost a permission or changed its name; custom roles and both companies unchanged.
- Then the seed, after a second backup: `backups/mediflow_dev-before-seed-0008-2026-12-02T21-47-21-567Z.json` (same contents, taken after the migration, read back first). `pnpm db:seed` reported "Permissions and platform roles are up to date".
- Checked afterwards, against that backup: the permission catalog has 26 entries, exactly the code's list, with `transfers.manage` and `transfers.receive` added and none removed; both owner roles hold exactly the 22 company permissions and lost none; the Platform Super Admin role holds only the four platform permissions; no other role changed; no company role holds a platform permission; both companies unchanged.

## 2026-12-03: Phases 3d to 3g, stock views, adjustments, transfers, reports

- **3d.** `InventoryQueryService`: overview, stock list with product, barcode, SKU, category, brand, location, batch, stock-status and expiry filters, product stock per location and batch with recent movements, movement history with balance before and after and user names. Reorder levels per location and product (`stock_reorder_levels`) for low stock. Expiry uses the company time zone and `expiryWindows`.
- **3e.** `StockAdjustmentService`: increase and decrease with a reason from a fixed list, batch of the product (or a new batch to increase), ADJ number, `clientRequestId`, posted once through `InventoryLedger`, never edited.
- **3f.** `StockTransferService`: draft, dispatch (source −available, destination +inTransit), partial and full receipts, cancellation with return of what is in transit, all through the ledger. New balance bucket `inTransit`. Every operation writes the guards of both locations; deactivation counts open transfers (`LOCATION_HAS_OPEN_TRANSFERS`) and in-transit stock (R3). Lines lock their packaging levels (R5).
- **3g.** `InventoryReportService`: nine reports as JSON and streamed CSV with the same filters and scopes, values only with costs, formula injection defused, 50 000-row cap.
- Permissions `transfers.manage`, `transfers.receive`. Migration 0008 (grants, two collections, indexes, validator for `inTransit`), run twice in a test. **Not applied to Atlas.**
- Infrastructure: `TenantScopedRepository.aggregateIn` (company `$match` first). Catalog: `ProductService.getMany`; `CategoryService` and `UnitService` exported. No 3a–3c behaviour changed.
- Files: `src/modules/inventory/{domain,application,infrastructure,presentation}` (new: `adjustment.ts`, `transfer.ts`, `reorder-level.ts`, `stock-status.ts`, `csv.ts`, `inventory-query.service.ts`, `stock-adjustment.service.ts`, `stock-transfer.service.ts`, `inventory-report.service.ts`, `mongo-document.repositories.ts`, `stock.dto.ts`, `stock.controllers.ts`), `stock-location-activity.ts`, `stock-guard.module.ts`, `inventory.module.ts`, `0008-phase-3d-3g.ts`, `permission-catalog.ts`.
- OpenAPI: 96 to 113 operations, none removed.
- **Tests (focused, not the full suites):** new `test/integration/inventory-3d-3g.int-spec.ts` (19: scope and isolation of views, cost hiding, reorder-level status, adjustments up and down, negative refused, parallel duplicate posts, transfer draft/dispatch/partial/full receipt, duplicate dispatch and receipt, over-receipt, cancellation with return, permissions at each end, R3 inactive ends and open transfers, R3 races of creation against deactivation of either end and of a receipt against deactivation of the destination, CSV scope, cost columns and escaping, reports with filters, migration 0008, R1 across transfers) and `test/e2e/inventory-3d-3g.e2e-spec.ts` (4: HTTP access, cost hiding, CSV headers and escaping, platform admin refused). Rerun: unit (182), integration `inventory`, `tenant-isolation`, `database`, E2E `inventory`, `api-contract`, `organization`. All passed. Two expectations changed on purpose (buckets with `inTransit`, two new collections).
- **Found while testing:** a `$group` stage lost its `$` field prefixes in an edit; the integration tests caught it.
- Checks: typecheck, ESLint and Prettier on changed files, `nest build`, `openapi:export`. All runs on temporary in-memory databases; no Atlas, no seed, no `.env` change, no commit.
- **Left:** transfer approval, reservations, counts and reconciliation, PDF/Excel, notifications, contracts for goods receiving (phase 4) and POS (phase 5). Apply migration 0008 to Atlas after review and a backup.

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
