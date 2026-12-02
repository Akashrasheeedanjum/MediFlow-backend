# Phase 3: Products and Inventory

Architecture approved on 2026-12-02 with decisions D-01 to D-40 (see [DECISIONS.md](DECISIONS.md)). Phase 3 is built in sub-phases; each ends with a review.

| Sub-phase | Content                                                                       | State   |
| --------- | ----------------------------------------------------------------------------- | ------- |
| 3a        | Units, categories, brands, catalog permissions, currency lock, expiry windows | ✅      |
| 3b        | Products: SKU, barcodes, packaging, prices, costs, custom fields, statuses    | ✅      |
| 3c        | Stock ledger, batches, opening stock, location deactivation guard             | ✅      |
| 3d        | Stock views: on hand, batches, expiry, low stock, movements                   | ⬜ next |
| 3e        | Stock adjustments                                                             | ⬜      |
| 3f        | Stock transfers                                                               | ⬜      |
| 3g        | Valuation, exports, ledger check, contracts for receiving and POS             | ⬜      |

Code: `src/modules/catalog` for the catalog, `src/modules/inventory` for stock.

## Mandatory rules for phase 3c onwards

Approved on 2026-12-02, after the review of 3a and 3b. They bind every later sub-phase.

| Rule                    | Requirement                                                                                                                                                                                                                                                                                                                                      | Applies in  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| R1 Batch identity       | Batch numbers are unique per product within a company: a unique index on `tenantId + productId + batchKey`, where `batchKey` is the normalized batch number                                                                                                                                                                                      | 3c          |
| R2 Batch tracking fixed | Once stock movements or balances exist for a product, its `tracksBatches` setting cannot change. The check and the change run in one transaction and conflict with the first stock write                                                                                                                                                         | 3c          |
| R3 Location guards      | Location guards protect stock operations and open transfers, for both the source and the destination location. Deactivating a location is refused while it holds stock or has open transfers. Concurrent deactivation must be tested against stock operations and against transfer operations (create, approve, dispatch, receive) at either end | 3c, 3e, 3f  |
| R4 Currency lock        | Currency locking is atomic against concurrent currency updates and first price or cost saves. Already built in 3a/3b (see Currency); keep it, do not rewrite it                                                                                                                                                                                  | 3a/3b, done |
| R5 Packaging lock       | When 3c starts recording stock movements, every movement and every document line that uses a packaging level locks that level (`ProductService.lockPackaging`) in the same transaction. From then on its unit and conversion factor, and the product's base unit, cannot change                                                                  | 3c          |

**State after 3c:** R1, R2 and R5 are built and tested, including their races. R3 is built and tested for stock operations at a location; the transfer part (source and destination) follows in 3f. R4 was built in 3a/3b and is unchanged.

## Units (3a)

A unit is how a product is counted or packed: tablet, strip, box, bottle. Dosage forms (syrup, cream, injection) are a product attribute, never a unit (D-03).

| Rule        | Detail                                                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Owner       | Each company has its own units (D-02)                                                                                                  |
| Starter set | TAB, CAP, STRIP, BOX, BTL, VIAL, AMP, PC, PACK, TUBE, SACHET. Copied at company creation, and by migration 0005 for existing companies |
| Code        | `^[A-Z][A-Z0-9_]{0,9}$`, unique per company, never changes                                                                             |
| Name        | Can change; products refer to units by id                                                                                              |
| Deactivate  | Refused (`UNIT_IN_USE`) while an active product uses the unit as base or in an active level                                            |
| Limit       | 200 per company                                                                                                                        |

New companies get the units through `TenantStarterData`, a contract in `core/contracts` that the catalog implements. Tenancy calls it inside the transaction that creates the company, without importing catalog code.

## Categories (3a)

- A tree of at most three levels (D-06). Each category stores `parentId`, `ancestorIds` (root first) and `depth`.
- Names are unique among siblings, ignoring case (`CATEGORY_NAME_TAKEN`).
- Moving a category (a new `parentId`) moves its subtree; descendants get new ancestors in the same transaction. Refused: below itself (`CATEGORY_CYCLE`), or deeper than three levels counting the subtree (`CATEGORY_DEPTH`).
- A parent must exist and be active (`CATEGORY_PARENT_INACTIVE`).
- Deactivating needs no active subcategory (`CATEGORY_HAS_CHILDREN`) and no active product in it (`CATEGORY_IN_USE`). Activating needs an active parent.
- Custom fields of the entity `category`, through `CustomFieldValuesService` (D-07). Product fields that apply only to some categories wait for the phase 7 form builder.

## Brands (3a)

Name unique per company, ignoring case and extra spaces (`BRAND_NAME_TAKEN`). Deactivation is refused while active products have the brand (`BRAND_IN_USE`). Manufacturer is free text on the product (D-05).

## Races between a record and the records that depend on it

A deactivation counts the active dependants, then writes the record. Every write that depends on a record being active also writes that record (`lastReferencedAt`):

| Writer                               | Writes                        |
| ------------------------------------ | ----------------------------- |
| Product saved or set active          | Its category, brand and units |
| Category created, moved or activated | Its new parent                |
| Category moved                       | Itself and every descendant   |

MongoDB lets only one of two transactions that write the same record commit; the other is retried and then sees the first one's result. So a unit is never inactive while an active product uses it, a category never ends below itself, and a child is never active below an inactive parent. Integration tests run these races.

## Products (3b)

| Field                                     | Rule                                                                                                                                     |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                                    | 1 to 150                                                                                                                                 |
| `sku`                                     | Required, entered by hand, `^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$`, unique per company ignoring case (`skuKey`). Can change, audited (D-08) |
| `genericName`                             | Optional. Products with the same generic name are variants (D-04); the list filters by it                                                |
| `brandId`, `categoryId`                   | Optional for drafts; category required to be active                                                                                      |
| `dosageForm`                              | Fixed list of 20, or none (D-03)                                                                                                         |
| `strength`, `manufacturer`, `description` | Free text                                                                                                                                |
| `baseUnitId`                              | Required when there are packaging levels                                                                                                 |
| `taxClassId`                              | null means the company default                                                                                                           |
| `packaging`                               | Up to 10 levels, below                                                                                                                   |
| `currency`                                | The currency of all amounts, set by the first amount                                                                                     |
| `status`                                  | `draft`, `active`, `inactive`. Never deleted (D-10)                                                                                      |
| `version`                                 | Starts at 1, increases with every change                                                                                                 |
| `customFields`                            | Entity `product`, through `CustomFieldValuesService`                                                                                     |

### Packaging levels and units (D-01)

```text
Paracetamol 500 mg      base unit: Tablet
 ├── Tablet   factor 1     sold     price 5.00
 ├── Strip    factor 10    sold     price 48.00
 └── Box      factor 100   sold, bought   price 450.00   cost 300.00   barcode 896…
```

- Quantities are whole base units. A level holds `factor` base units, a whole number from 1 to 100 000. Conversions are exact integer arithmetic (`domain/quantity.ts`).
- Exactly one level has factor 1, uses the base unit and is active. Each unit appears once per product.
- `price` is per level and only on sold levels; `cost` only on bought levels. Both are integers in minor units of the company currency, from 0 to 10^12 (D-11, D-13). No branch prices yet.
- A level used by a document or stock movement is **locked** (`ProductService.lockPackaging`, for phase 3c and later). Its unit and factor never change, it cannot be removed, only deactivated, and the product's base unit stays (`PACKAGING_LOCKED`). New levels can always be added; unlocked ones removed.
- Levels keep their ids; a level sent without an id is a new level.

### Barcodes (D-09)

- One optional barcode per level, compared in capitals, `^[A-Z0-9][A-Z0-9.-]{0,63}$`.
- `product_codes` holds one record per barcode with a unique index on company and code, so the database refuses duplicates even under parallel saves (`BARCODE_TAKEN`, with the codes in `details`).
- Records are never deleted: a barcode stays with its product even when removed from a level or when the product is deactivated, and no other product can take it.
- `GET /tenant/products/lookup?code=` finds a current barcode first, then an SKU. A barcode that its product no longer uses finds nothing.

### Statuses

| From     | To                 | Check                                                                                                                                                                                                                             |
| -------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| new      | draft or active    | Name and SKU always; active also needs completeness                                                                                                                                                                               |
| draft    | active or inactive | Active: category, base unit, an active base level, a sold level, a price on every sold level, and active category, brand, units and tax class (`PRODUCT_INCOMPLETE`, `PRODUCT_REFERENCE_INACTIVE`, with the reasons in `details`) |
| active   | inactive           |                                                                                                                                                                                                                                   |
| inactive | active             | Same as draft to active                                                                                                                                                                                                           |

Never back to draft (`INVALID_STATUS_TRANSITION`). Edits of an active product keep it complete. Bulk status changes (up to 100) are all or nothing (`BULK_STATUS_REFUSED`, with each refused product and reason).

### Versions

Edits send `expectedVersion`. The service compares it, and the update filters on it as well, so of two parallel edits from the same version exactly one wins; the other gets `409 VERSION_CONFLICT`. Status changes take an optional `expectedVersion`.

### Currency (D-12)

1. A price or cost can only be saved after the company has chosen its currency (`CURRENCY_REQUIRED`).
2. The request names the currency its amounts were entered in. It must be the company's (`CURRENCY_MISMATCH`), so amounts are never read in another currency.
3. Saving the first amount marks the currency locked. The lock writes the settings record, as does a change of the currency, so the two cannot both commit. Afterwards the currency cannot change (`CURRENCY_LOCKED`). Audit: `settings.currency-locked`, once.

### Costs (D-14)

- `catalog.costs.read` (company-wide or at any branch, owners always) is needed to see costs. Without it the API leaves `cost` out of every product response (list, detail, lookup, bulk), and `costsVisible` is false.
- Without it, sending any `cost` is refused (`403 COSTS_FORBIDDEN`). Edits by such users keep the stored costs.

### History

Products are never deleted. Audit entries name the changed fields (`product.updated` with `changed`), never values. Later documents will copy SKU, name, unit and factor into their lines, so history stays as it was.

## Stock ledger, batches and opening stock (3c)

Code: `src/modules/inventory`.

### Ledger

`InventoryLedger.apply` is the only writer of stock. It runs inside the transaction of the document that causes the change, and for each call:

1. writes the guard of every location involved, then refuses inactive locations (`LOCATION_INACTIVE`) (R3);
2. records the use of each product's packaging levels and marks the product as having stock (`ProductService.recordStockUse`, R2 and R5);
3. changes the balances in a fixed order (location, product, batch). A decrease applies only where enough is there (`INSUFFICIENT_STOCK`, with the lines in `details`); nothing ever goes below zero;
4. appends one movement per line, with the change and the balance after it.

| Record         | Collection              | Rule                                                                                                                                                                           |
| -------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Batch          | `batches`               | Unique on `tenantId + productId + batchKey` (R1). Expiry fixed; cost as amount per base quantity                                                                               |
| Balance        | `stock_balances`        | One per location, product and batch (null without batches). Buckets `available`, `reserved`, `damaged` in whole base units. A database validator refuses any bucket below zero |
| Movement       | `stock_movements`       | Append-only. Kind, change, balance after, entered quantity and level, cost, document, actor                                                                                    |
| Location guard | `stock_location_guards` | One per location, written by every stock write and every deactivation                                                                                                          |
| Stock document | `stock_adjustments`     | 3c writes kind `opening` only. Number from the `stock-adjustment` series (ADJ), per location                                                                                   |

Every balance equals the sum of its movements; an integration test checks it.

### Concurrency

| Race                                                            | Protection                                                                   |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Two removals of the last units                                  | Conditional decrease; one waits for the other, the second finds too little   |
| Two first receipts of the same batch or balance                 | Unique index; the second transaction runs again and finds the first's record |
| First stock and a change of batch tracking (R2)                 | Both write the product                                                       |
| Stock in a level and a change of its factor (R5)                | Both write the product                                                       |
| Stock arriving or leaving and deactivation of the location (R3) | Both write the location guard                                                |
| The same request posted twice                                   | `clientRequestId`, unique per company; the repeat returns the first document |

Each race has an integration test that runs both sides in parallel.

### Batches and tracking

- `tracksBatches` on the product, true by default and for older products (D-15). With it, every stock line needs a batch number and a real expiry date; without it, none (`BATCH_NOT_TRACKED`).
- It cannot change once the product has stock (`TRACKING_LOCKED`, R2). Products show `stockStarted`.
- A batch number already used for the product reuses that batch; another expiry or manufacturing date is refused (`BATCH_EXPIRY_MISMATCH`, `BATCH_MANUFACTURING_MISMATCH`). The same number on another product is another batch.
- Expiry dates are calendar days (`YYYY-MM-DD`). The interface turns a month-only date into the last day of that month (D-17).
- `GET /tenant/batches?productId=` lists batches, earliest expiry first.

### Opening stock (D-23)

- `POST /tenant/inventory/opening-stock` with a location, an optional note, `clientRequestId`, and up to 200 lines: product, packaging level, whole quantity of that level, batch number, expiry, manufacturing date, and cost per level.
- Needs `inventory.adjust` at that location; elsewhere the location reads as missing (`404`). Active products and active levels only.
- Posted at once, never changed; corrections are adjustments (3e). Lines keep copies of SKU, name, unit, factor, batch and expiry.
- Costs need `catalog.costs.read` (`COSTS_FORBIDDEN`) and the company currency, which they lock (R4). A new batch takes the line's cost; an existing batch keeps its own. Without the permission, costs are left out of documents and batches.
- Every invalid line is reported at once (`OPENING_STOCK_INVALID`, `details: [{ line, code }]`).
- Audit: `stock.opening-posted`, and `product.packaging-locked` for levels used the first time.

### Location deactivation (R3)

Deactivating a location asks the inventory through the `LocationActivity` contract, in the same transaction: it writes the guard and refuses while any balance there holds stock (`LOCATION_HAS_STOCK`). Open transfers, at source and destination, are added to the same check in 3f, with their own concurrency tests.

### Access

| Permission         | Starting roles                                                                                                | Routes                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `inventory.read`   | Owner, Company Admin, Branch Manager, Pharmacist, Cashier, Inventory Manager, Procurement Manager, Accountant | Documents and batches, at permitted locations |
| `inventory.adjust` | Owner, Company Admin, Branch Manager, Inventory Manager                                                       | Posting at the locations where it is held     |

### Migration 0007

Grants the two permissions to the starting roles of existing companies (custom roles untouched), creates the five collections with their indexes, and sets the validator of `stock_balances`. Products are not rewritten. Runs twice without change. Applied to Atlas (`mediflow_dev`) on 2026-12-03 after a backup, followed by the seed.

## Settings added (3a)

| Setting          | Default        | Rule                                                                                |
| ---------------- | -------------- | ----------------------------------------------------------------------------------- |
| `expiryWindows`  | `[90, 60, 30]` | 1 to 5 different whole days from 1 to 730, stored largest first. Used from phase 3d |
| `currencyLocked` | false          | Read-only, set by the first amount                                                  |

Records saved before read these defaults and are not rewritten. `PUT /tenant/settings` without `expiryWindows` keeps the stored ones.

## Access (D-39)

| Permission           | Starting roles                                                                           | Routes                                  |
| -------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------- |
| `catalog.read`       | All ten                                                                                  | Every catalog read, at any location     |
| `catalog.manage`     | Owner, Company Admin, Pharmacist, Inventory Manager                                      | Every catalog change, company-wide only |
| `catalog.costs.read` | Owner, Company Admin, Branch Manager, Inventory Manager, Procurement Manager, Accountant | Costs in responses and requests         |

The catalog is shared by all branches, so changing it needs the permission company-wide: a pharmacist assigned to one branch reads only. The platform admin never holds a company scope and reaches no catalog route. `inventory.*` and `transfers.*` arrive with 3c to 3f.

## Migrations

| Migration       | Does                                                                                                                                                                                                                                                  |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0005-phase-3a` | Grants the catalog permissions to the starting roles of existing companies (custom roles untouched), creates `units`, `categories`, `brands` with indexes, adds missing starter units per company by code (existing units keep their name and status) |
| `0006-phase-3b` | Creates `products` and `product_codes` with indexes                                                                                                                                                                                                   |

Both run twice without change. Tested on Phase 2d-shaped data. Applied to the development database on Atlas (`mediflow_dev`) on 2026-12-02, after a backup.

## Not in 3a to 3c

Product images (D-33, no storage provider), import (D-35), label printing, stock views and expiry lists (3d), adjustments (3e), transfers (3f), reports (3g), prescription rules (D-34), branch prices.
