# Decisions

## Decided

| Topic                               | Decision                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Database                            | MongoDB Atlas with Mongoose, shared collections with `tenantId`                                                                      |
| Roles                               | The ten roles of the requirements, plus custom roles. Platform Super Admin is separate                                               |
| Country                             | Configurable. No country's tax, licence or prescription rules are hardcoded                                                          |
| Company creation                    | Both ways are supported. Self-registration is off at first: only the Platform Admin creates a company and invites its Pharmacy Admin |
| Platform Admin and company data     | No access to stock, sales, customers, prescriptions or other records. Basic information and status only                              |
| Support access                      | Not built. If ever: temporary, explicitly authorized, fully audited                                                                  |
| Platform approval                   | Configurable, off at first                                                                                                           |
| Branches and warehouses             | One location architecture with types                                                                                                 |
| Roles per branch                    | Yes                                                                                                                                  |
| Employees                           | Records can exist without a login. No payroll                                                                                        |
| Email and file storage              | Interfaces only. No provider yet                                                                                                     |
| Password reset and invitation pages | Part of phase 2b                                                                                                                     |

The term "Pharmacy Admin" means the first person of a company, who gets the role Company Owner.

## Phase 2c, proposals used

Taken from the analysis because they keep every option open. Change them here if the product owner decides otherwise.

| Topic                 | Used                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| Q-11 Currency         | One per company, chosen by the company. No default currency                                            |
| Q-12 Document numbers | Prefix + branch code + running number per type, without gaps. Counting per company is a setting        |
| Q-27 Tax              | Tax classes with one rate each. Included or added, and rounding per line or per document, are settings |
| Tax changes           | A new rate or setting applies to new documents only. Documents keep what they were made with           |

Still open for phase 5: several taxes on one line, yearly restart of numbers.

## Phase 2d, approved on 2026-12-02

Details in [PHASE-2D.md](PHASE-2D.md).

| Topic                | Decision                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| Storage              | Definitions in their own collection. Values on the business record under `customFields`, keyed by the field key |
| First entities       | Employees and locations, as the reference integration. No new business modules                                  |
| Types                | text, long_text, number, decimal, boolean, date, date_time, select, multi_select, email, phone, url             |
| Decimals             | Strings in the API, Decimal128 in the database                                                                  |
| Required fields      | Checked on create and on every edit through the record's form. Status-only operations are exempt                |
| Permissions          | `customFields.read` for all ten starting roles, `customFields.manage` for Owner and Company Admin, company-wide |
| Deletion             | Never. Definitions are deactivated, keys stay reserved, stored values stay readable                             |
| Fixed after creation | Key, entity and type                                                                                            |
| Compatibility        | Existing records and requests work unchanged. Records are never rewritten to add custom fields                  |

## Phase 3, approved on 2026-12-02

All of D-01 to D-40 of the Phase 3 proposal were approved, with the proposals as written. Details of what is built: [PHASE-3.md](PHASE-3.md).

| ID           | Topic                                                          | Decision                                                                                     |
| ------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| D-01         | Units (Q-13)                                                   | Per-product packaging levels with whole factors to one base unit. Whole base units only      |
| D-02         | Unit list                                                      | Company-owned, starter set copied at creation and by migration                               |
| D-03         | Dosage form                                                    | A product attribute from a fixed, extendable list. Never a unit                              |
| D-04         | Variants (Q-14)                                                | Separate products, grouped by generic name                                                   |
| D-05         | Brand, manufacturer                                            | Brand is an entity; manufacturer is free text                                                |
| D-06         | Categories                                                     | At most three levels, one category per product                                               |
| D-07         | Category custom fields                                         | Fields on the category record. Category-specific product fields wait for the phase 7 builder |
| D-08         | SKU                                                            | Required, entered by hand, unique per company ignoring case, editable with audit             |
| D-09         | Barcodes                                                       | One per packaging level, unique per company, reserved to its product for good                |
| D-10         | Product lifecycle                                              | Draft, Active, Inactive. Never deleted                                                       |
| D-11         | Prices (Q-15)                                                  | Per sellable level, company-wide. No branch or batch prices yet                              |
| D-12         | Currency                                                       | Required before any amount, locked once one exists                                           |
| D-13         | Valuation (Q-16)                                               | Batch cost as an exact amount per quantity (3c)                                              |
| D-14         | Costs                                                          | `catalog.costs.read`, enforced by the API                                                    |
| D-15 to D-32 | Batches, expiry, stock, adjustments, transfers, location guard | As proposed; built in 3c to 3f                                                               |
| D-33         | Product images                                                 | Deferred until a storage provider is chosen                                                  |
| D-34         | Prescription flags                                             | None; companies may use custom fields                                                        |
| D-35         | Import, export                                                 | Export in 3g, import later                                                                   |
| D-36         | Labels, counts, alerts                                         | Not in phase 3                                                                               |
| D-37         | Product edits                                                  | Optimistic versions                                                                          |
| D-38         | Double submits                                                 | `clientRequestId` on stock documents (3e, 3f)                                                |
| D-39         | Permissions                                                    | `catalog.read`, `catalog.manage` (company-wide only), `catalog.costs.read`; matrix in ROLES  |
| D-40         | Documentation                                                  | `PHASE-3.md` in this folder                                                                  |

### Phase 3a/3b, choices made while building

Change them here if the product owner decides otherwise.

| Topic                       | Used                                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Starter units               | The nine of the brief plus Tube and Sachet                                                                                                       |
| Currency of a request       | A request with amounts names their currency; a different company currency is refused, never converted                                            |
| Removed barcodes            | Stay reserved to their product, also when removed from a level. Only that product can use them again                                             |
| Brand and unit deactivation | Refused while active products use them, like categories                                                                                          |
| Draft references            | A draft may keep a category, brand or unit that was deactivated later; it cannot become active with it                                           |
| Costs on products           | A reference purchase cost per bought level. Batch costs for valuation come with 3c                                                               |
| Tax class                   | Optional on the product; null means the company default                                                                                          |
| Limits                      | 200 units, 1000 categories per company, 10 packaging levels, factor up to 100 000, amounts up to 10^12 minor units, 100 products per bulk change |

### Phase 3c onwards, mandatory rules (2026-12-02)

| Topic           | Decision                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------ |
| Batch identity  | Unique per product within a company: `tenantId + productId + batchKey`                                             |
| Batch tracking  | `tracksBatches` cannot change once stock movements or balances exist                                               |
| Location guards | Protect stock operations and open transfers at source and destination; concurrent deactivation tested against both |
| Currency lock   | Atomic against concurrent currency changes and first price or cost saves. Built in 3a/3b, kept as is               |
| Packaging lock  | Enforced from 3c: recording a movement or document line locks the level's unit and conversion factor               |

Details: rules R1 to R5 in [PHASE-3.md](PHASE-3.md).

### Phase 3c, choices made while building

| Topic                  | Used                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Opening stock document | Posted at once, no draft. Numbered from the stock adjustment series (ADJ), per location                                        |
| Products for stock     | Active products and active packaging levels only                                                                               |
| Batch cost             | Set by the first line that creates the batch; later lines keep their own cost on the line and movement                         |
| Batch dates            | Expiry must match an existing batch; a manufacturing date must match when both are known                                       |
| Expired batches        | Opening stock of an already expired batch is accepted, because the stock physically exists. Selling it is blocked from phase 5 |
| Location guard         | A global module holds balances and guards, so organization can ask without importing the inventory                             |
| Reading stock          | Documents and batches only; balances, expiry views and movements are 3d                                                        |

### Phases 3d to 3g, choices made while building (2026-12-03)

Change them here if the product owner decides otherwise. Details in [PHASE-3.md](PHASE-3.md).

| Topic                     | Used                                                                                                                                                                                                                              |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Low stock                 | Reorder level per location and product in base units (new `stock_reorder_levels`), set with `inventory.adjust`. Low: available at or below it; out: none                                                                          |
| Stock status              | Of a product at a location, all batches together                                                                                                                                                                                  |
| Expiry views              | Company time zone for "today", company `expiryWindows` (3a) unchanged. Expired the day after the expiry date                                                                                                                      |
| Reserved stock            | Shown, never written: no reservation exists before orders                                                                                                                                                                         |
| Adjustment documents      | Same collection and ADJ series as opening stock, kind `adjustment`. Posted at once, no draft, corrected by a new adjustment                                                                                                       |
| Adjustment reasons        | A fixed list in code, each with its allowed directions; `other` needs a note. A company-editable list can come with the phase 7 configuration work                                                                                |
| Adjustment of new batches | An increase may name a new batch number with expiry (found stock); a decrease needs an existing batch of the product                                                                                                              |
| Transfer statuses         | Draft, dispatched, partially received, received, cancelled. No approval step yet (D-27/Q-21 open); drafts are not edited, they are cancelled                                                                                      |
| In transit                | A fourth balance bucket `inTransit` at the destination, written by the ledger. It counts as held there for rule R3                                                                                                                |
| Receipts                  | In base units per line, never above what is in transit; cancelling after dispatch returns the rest to the source                                                                                                                  |
| Transfer permissions      | `transfers.manage` at the source (create, dispatch, cancel), `transfers.receive` at the destination. Reading with `inventory.read` at either end                                                                                  |
| Valuation                 | Batch cost, else the product's reference purchase cost of its smallest bought level. Shown only with `catalog.costs.read`                                                                                                         |
| Reports                   | One definition per report serves the JSON view and the CSV export, through the same location scopes. CSV only, 50 000 rows at most, formulas defused                                                                              |
| Product import            | New products only; existing SKUs and barcodes rejected, never updated. References matched by name, never created. Up to 5 000 rows, 5 MB, two packaging levels. Background run in the server process, resumable; no job queue yet |
| Spreadsheet files         | Own small XLSX and CSV code in `src/common/spreadsheet` instead of a library: bounded, no XML entities, no formulas evaluated                                                                                                     |
| Aggregations              | `TenantScopedRepository.aggregateIn` always starts with the company `$match`; the schema guard still refuses joins                                                                                                                |

## Phase 5, used (2026-12-03)

| Topic              | Used                                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Walk-in sales      | No customer needed; a chosen customer must be active and is snapshotted on the sale                                                                             |
| Prices and totals  | Computed by the server from the catalog and settings at posting; preview uses the same code. Sale discount spread by largest remainder; integers in minor units |
| Batches at the POS | FEFO suggested (unexpired, soonest expiry first); expired batches cannot be sold                                                                                |
| Posted sales       | Never edited. Payments, returns and cancellation are the only changes, each version-checked                                                                     |
| Payments           | Recorded by hand, several methods per sale, never more than owed. Cash change is not recorded                                                                   |
| Damaged returns    | Go to the `damaged` bucket, never back to `available`. Expired batches can only come back damaged                                                               |
| Refunds            | Optional, at most what was paid beyond what remains owed after the return; recorded as `refund` payments                                                        |
| Cancellation       | Only without returns; puts all stock back and refunds what was paid with one method                                                                             |
| Return policy text | Not configurable yet (no setting exists); receipts print a fixed thank-you line                                                                                 |

## Phase 8, production readiness (2026-12-03)

| Topic               | Used                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Proxy hops          | `TRUST_PROXY_HOPS` is required in production (0 written out when there is no proxy): a silent 0 behind a proxy shares one rate limit |
| Database name       | Production refuses names ending in `_dev`, `_development`, `_test`, or `test`, to catch copied configuration                         |
| Expensive routes    | Third throttler bucket `expensive`, opt-in with `@ExpensiveRateLimited()`, like `@AuthRateLimited()`                                 |
| Caching             | `Cache-Control: no-store` on every API response; file routes may override                                                            |
| Fatal errors        | Logged as one pino-style JSON line (level 60) with `serializeError`, then exit 1; the host restarts the process                      |
| Email in production | Not invented: no provider chosen. Recorded as blocker B1 in PRODUCTION-CHECKLIST                                                     |
| Instances           | One backend instance until rate limits use a shared store                                                                            |

## Open

All questions of the analysis are in `docs/product/MEDIFLOW-PRODUCT-OVERVIEW.md`, outside this repository.
