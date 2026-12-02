# Phase 3: Products and Inventory

Architecture approved on 2026-12-02 with decisions D-01 to D-40 (see [DECISIONS.md](DECISIONS.md)). Phase 3 is built in sub-phases; each ends with a review.

| Sub-phase | Content                                                                       | State |
| --------- | ----------------------------------------------------------------------------- | ----- |
| 3a        | Units, categories, brands, catalog permissions, currency lock, expiry windows | ✅    |
| 3b        | Products: SKU, barcodes, packaging, prices, costs, custom fields, statuses    | ✅    |
| 3c        | Stock ledger, batches, opening stock, location deactivation guard             | ✅    |
| 3d        | Stock views: on hand, batches, expiry, low stock, movements                   | ✅    |
| 3e        | Stock adjustments                                                             | ✅    |
| 3f        | Stock transfers                                                               | ✅    |
| 3g        | Valuation, reports, CSV exports                                               | ✅    |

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

**State after 3g:** all five rules hold for adjustments and transfers as well. Every stock change of 3e and 3f goes through `InventoryLedger` (R2, R3, R5 with it); transfers write the guards of both locations and deactivation counts open transfers (R3, tested in parallel at both ends); batches keep their identity across locations (R1); R4 is unchanged.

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

## Stock views (3d)

Code: `application/inventory-query.service.ts`, `domain/stock-status.ts`. Reads only what the ledger wrote: balances, batches, movements. No second copy of stock exists.

| Endpoint                                     | Returns                                                                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /tenant/inventory/overview?locationId=` | Products in stock, available and in-transit totals, low and out-of-stock pairs, batches per expiry window, expired batches, stock value (with costs only) |
| `GET /tenant/inventory/stock`                | One row per location, product and batch, paged. Filters below; sort `updatedAt`, `expiryDate`, `available`                                                |
| `GET /tenant/inventory/products/{id}/stock`  | Per location (with reorder level and status), per batch, and the 20 newest movements                                                                      |
| `GET /tenant/inventory/movements`            | Movement history, newest first: document, kind, change, balance before and after, user                                                                    |
| `PUT /tenant/inventory/reorder-levels`       | Sets the reorder level of a product at a location (`inventory.adjust` there). 0 removes it                                                                |

- **Filters** of the stock list: product text (name, generic name, SKU), SKU, barcode (exact, like a scan), category with subcategories, brand, location, batch number (start), stock status, expiry status with a window. A product search matches at most 2000 products; a narrower search finds the rest.
- **Rows** carry product name, SKU, category, brand, base unit, batch, expiry with status and days left, available, reserved, damaged, in transit, the product's total at that location, its reorder level and stock status. `unitCost` and `value` only with `catalog.costs.read`; otherwise the keys are absent.
- **Stock status** is of a product at a location (all batches): `out` when nothing is available, `low` at or below the reorder level, else `in_stock`. Without a reorder level a product is never low. The overview counts out-of-stock pairs of active products only.
- **Reorder levels** (new, the requirements' "reorder thresholds"): `stock_reorder_levels`, one per company, location and product, whole base units. Configuration, not stock; the ledger is not involved. Audit `stock.reorder-level-set`.
- **Expiry** uses the company's time zone for "today" and its `expiryWindows` (3a), unchanged. A batch is expired the day after its expiry date. Filters: `expired`, `expiring` within a window (default the largest), `ok` (beyond it). The expiry page is the stock list with the expiry filter on.
- **Reserved** is shown because the bucket exists since 3c; nothing writes it yet. No reservation was invented.
- **Movements** are append-only (3c). The API offers no edit or delete; "before" is computed as after minus change.
- **Value**: available × batch cost; for stock without a batch cost, the product's reference purchase cost of its smallest bought level. Rounded half up per group, minor units.

## Stock adjustments (3e)

Code: `application/stock-adjustment.service.ts`, `domain/adjustment.ts`.

| Endpoint                                   | Access                                     |
| ------------------------------------------ | ------------------------------------------ |
| `GET /tenant/inventory/adjustment-reasons` | `inventory.read`                           |
| `GET /tenant/inventory/adjustments`        | `inventory.read`, permitted locations only |
| `GET /tenant/inventory/adjustments/{id}`   | `inventory.read`, permitted locations only |
| `POST /tenant/inventory/adjustments`       | `inventory.adjust` at the chosen location  |

- Stored in `stock_adjustments` as kind `adjustment`, next to opening stock, numbered from the same ADJ series per location (`DocumentNumberService`). Posted at once, never edited or deleted (no draft: the existing stock documents have none). A wrong adjustment is corrected by a new one in the other direction.
- One reason per document from a fixed list: `count_correction`, `damaged`, `expired`, `lost`, `theft`, `found`, `returned_to_stock`, `data_entry_error`, `other`. Each allows the directions that make sense (damaged only decreases, found only increases); `other` needs a note.
- Lines: direction, product (active), packaging level (active), whole quantity, and for products with batches an existing batch of that product (`batchId`), or to increase, a batch number with expiry found or created by the rules of R1. Every invalid line is reported at once (`ADJUSTMENT_INVALID`, `details: [{ line, code }]`).
- All changes go through `InventoryLedger` in the document's transaction: decreases apply only where enough is there (`INSUFFICIENT_STOCK`, nothing posted), and R2, R3 and R5 apply as for every movement.
- `clientRequestId` makes a repeat return the first document, also when both arrive at once.
- Lines keep the batch cost at posting for valuation; it is hidden without `catalog.costs.read`. Audit `stock.adjustment-posted`.

## Stock transfers (3f)

Code: `application/stock-transfer.service.ts`, `domain/transfer.ts`.

```text
draft ──dispatch──▶ dispatched ──receive part──▶ partially_received ──receive rest──▶ received
  │                     │                              │
  └──cancel──▶ cancelled ◀──cancel (rest returns)──────┘
```

| Endpoint                                         | Access                                                   |
| ------------------------------------------------ | -------------------------------------------------------- |
| `GET /tenant/inventory/transfers`                | `inventory.read` at the source or the destination        |
| `GET /tenant/inventory/transfers/{id}`           | Same                                                     |
| `POST /tenant/inventory/transfers`               | `transfers.manage` at the source; any active destination |
| `POST /tenant/inventory/transfers/{id}/dispatch` | `transfers.manage` at the source                         |
| `POST /tenant/inventory/transfers/{id}/receive`  | `transfers.receive` at the destination                   |
| `POST /tenant/inventory/transfers/{id}/cancel`   | `transfers.manage` at the source                         |

- Collection `stock_transfers`, numbers from the TRF series of the source location. Never deleted; every change filters on `version`. Lines keep copies of product, level, batch and expiry, and count `dispatched`, `received` and `returned` in base units.
- **Stock**: a draft moves nothing. Dispatch writes, through the ledger, `available −q` at the source and `inTransit +q` at the destination (kind `transfer-dispatch`). A receipt writes `inTransit −q, available +q` at the destination (`transfer-receive`). Cancelling after dispatch returns what is still in transit: `inTransit −q` at the destination, `available +q` at the source (`transfer-return`). Received quantities stay received.
- **In transit** is a fourth bucket of the destination's balance (`inTransit`). It is not on hand, but it is held there, so the destination cannot be deactivated while stock is on its way. The database validator refuses it below zero, like the other buckets.
- **Receipts** are in base units, per line, never more than is in transit (`RECEIPT_INVALID` with `OVER_RECEIPT`). A receipt with a `clientRequestId` already recorded changes nothing. Two receipts of the same remainder at once: the second one finds nothing left.
- **Repeats**: dispatching a dispatched transfer returns it unchanged; cancelling a cancelled one too. Dispatching a cancelled one is refused (`TRANSFER_CANCELLED`); cancelling a received one too (`TRANSFER_CLOSED`); receiving outside transit as well (`TRANSFER_NOT_IN_TRANSIT`).
- **Lines**: active product and level, whole quantity, an existing batch of the product for products with batches, each product and batch once (`TRANSFER_INVALID`). Stock is checked at dispatch (`INSUFFICIENT_STOCK`, the transfer stays a draft).
- **R5**: creating a transfer locks the packaging levels of its lines and the base level (`recordStockUse`), because receipts count in the base level.
- Without the permission at the right end the action is `403 TRANSFER_FORBIDDEN` for readers; for others the transfer does not exist (`404`).
- Audit: `stock.transfer-created`, `-dispatched`, `-received`, `-cancelled`.
- No approval step: the requirements' Pending Approval, Approved and Rejected wait for an approval workflow (see Not built).

### Rule R3 with transfers

| Operation                                  | Guards written                         | Checks                                                                                                       |
| ------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Create                                     | Source and destination, in fixed order | Both active                                                                                                  |
| Dispatch                                   | Both (and again by the ledger)         | Both active (ledger)                                                                                         |
| Receive                                    | Both                                   | Destination active (ledger)                                                                                  |
| Cancel after dispatch                      | Both                                   | Source and destination active (ledger)                                                                       |
| Deactivate a location (`LocationActivity`) | That location                          | No stock in any bucket (in transit included), no open transfer at either end (`LOCATION_HAS_OPEN_TRANSFERS`) |

Open means `draft`, `dispatched` or `partially_received`. Because both sides write the same guard, a transfer operation and a conflicting deactivation never both commit. Integration tests run creation against deactivation of the source and of the destination, and a receipt against deactivation of the destination, in parallel.

## Reports and export (3g)

Code: `application/inventory-report.service.ts`, `domain/csv.ts`.

| Report              | Rows                                                   | Filters                                                     |
| ------------------- | ------------------------------------------------------ | ----------------------------------------------------------- |
| `stock-by-product`  | Per product: buckets, balances, value                  | Location, product text, category, brand, batch              |
| `stock-by-location` | Per location: buckets, balances, value                 | Location, product text, category, brand                     |
| `stock-by-category` | Per category: products, buckets, value                 | Location, product text, category, brand                     |
| `stock-by-batch`    | Per product and batch, all locations                   | Location, product text, category, brand, batch, expiry      |
| `expiry`            | Per balance with stock, by expiry date                 | Location, product text, category, brand, batch, expiry      |
| `movements`         | Per movement                                           | Location, product text, batch, movement kind, date range    |
| `adjustments`       | Per adjustment line                                    | Location, reason, product, date range                       |
| `transfers`         | Per transfer line                                      | Location (either end), transfer status, product, date range |
| `low-stock`         | Per location and product at or below its reorder level | Location, product text, category, brand                     |

- `GET /tenant/inventory/reports/{report}` returns `columns` and `rows` (paged; document reports page by document). `GET /tenant/inventory/reports/{report}/export` returns the same report as CSV with the same filters. Both need `inventory.read` and read through the same services and location scopes as the screens.
- Value columns appear only with `catalog.costs.read`; without it they are removed from the columns and every row, in JSON and CSV.
- CSV: UTF-8 with BOM, every text quoted, quotes doubled, numbers unquoted. Text starting with `=`, `+`, `-`, `@`, tab or carriage return gets a leading apostrophe (formula injection).
- Export is written row by row from pages of 500 and stops at 50 000 rows. Grouped reports (by product, location, category, batch, low stock) are computed in memory, bounded by the number of products or locations of the company.
- PDF and Excel are not built.

## Access from 3d on

| Permission          | Starting roles                                                      | Routes                                                      |
| ------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------- |
| `inventory.read`    | Unchanged (3c)                                                      | Stock views, movements, documents, transfers, reports       |
| `inventory.adjust`  | Unchanged (3c)                                                      | Opening stock, adjustments, reorder levels, at the location |
| `transfers.manage`  | Owner, Company Admin, Branch Manager, Inventory Manager             | Create, dispatch, cancel, at the source                     |
| `transfers.receive` | Owner, Company Admin, Branch Manager, Inventory Manager, Pharmacist | Receive, at the destination                                 |

Every permission is per location and tenant-scoped. The platform admin holds no company scope and reaches none of these routes (`403`). Custom roles get nothing automatically.

### Migration 0008

`0008-phase-3d-3g`: grants `transfers.manage` and `transfers.receive` to the starting roles of existing companies above (custom roles untouched; owners get them from the seed), creates `stock_transfers` and `stock_reorder_levels` with their indexes, adds indexes for expiry lists (`tenantId + expiryDate` on balances), movement history (`tenantId + createdAt` on movements) and adjustment lists (`tenantId + kind + postedAt`), and extends the `stock_balances` validator to `inTransit ≥ 0`. No record is rewritten. Runs twice without change (tested). Applied to Atlas (`mediflow_dev`) on 2026-12-03 after a backup, followed by the seed.

## Product import (Excel and CSV)

Code: `src/modules/catalog/{domain/product-import.ts, application/product-import.service.ts, presentation/product-import.controller.ts}`, spreadsheet reading and writing in `src/common/spreadsheet`. Product master data only: stock, batches and expiry dates are never imported here (use opening stock), and the ledger is not involved.

### Flow

1. Download the template (optional). 2. Upload an `.xlsx` or `.csv`. 3. The server reads the file and checks every row; nothing is created. 4. The preview shows totals, problem counters and each row with its problems. 5. The user confirms. 6. Valid rows are created; rows with problems are skipped. 7. The result shows the counts, and an error report lists every row not imported.

### Endpoints

All need `catalog.manage` company-wide (like every catalog change); the service checks it again. Only the caller's company is read or written; the platform admin is refused (`403`).

| Endpoint                                           | Does                                                                                     |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /tenant/product-imports/template`             | The company's XLSX template: Products, Instructions and Reference sheets                 |
| `POST /tenant/product-imports` (multipart, `file`) | Reads and checks the file, stores the preview (`201`)                                    |
| `GET /tenant/product-imports`                      | Imports of the company, newest first                                                     |
| `GET /tenant/product-imports/{id}`                 | Status, totals, problem counters                                                         |
| `GET /tenant/product-imports/{id}/rows`            | Rows with values and problems, paged, filter `status` = valid, invalid, imported, failed |
| `POST /tenant/product-imports/{id}/confirm`        | Starts (or resumes) the import of the valid rows (`202`)                                 |
| `GET /tenant/product-imports/{id}/errors`          | CSV of every row not imported, with its problems and original values                     |

### Columns

Headers match ignoring case, spaces and `*`; unknown columns are ignored and listed. Amounts are per unit in the company currency, with a dot for decimals.

| Column                                                                           | Required | Maps to                                                                                  |
| -------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------- |
| SKU                                                                              | Yes      | `sku`, unique per company ignoring case                                                  |
| Product Name                                                                     | Yes      | `name`                                                                                   |
| Generic Name                                                                     |          | `genericName`                                                                            |
| Brand                                                                            |          | An active brand by name                                                                  |
| Category                                                                         |          | An active category by name, or by path `Parent > Child` when the name exists twice       |
| Manufacturer                                                                     |          | `manufacturer`                                                                           |
| Dosage Form                                                                      |          | One of the 20 dosage forms                                                               |
| Strength                                                                         |          | `strength`                                                                               |
| Base Unit                                                                        | Yes      | An active unit by code or name; the base packaging level (factor 1, sold)                |
| Tax Class                                                                        |          | An active tax class by code or name; empty: company default                              |
| Barcode                                                                          |          | Barcode of the base level                                                                |
| Selling Price                                                                    |          | Price of the base level; required for active products                                    |
| Purchase Price                                                                   |          | Reference cost of the base level; needs `catalog.costs.read`                             |
| Pack Unit, Units per Pack, Pack Barcode, Pack Selling Price, Pack Purchase Price |          | An optional second packaging level (factor 2 to 100 000)                                 |
| Tracks Batches                                                                   |          | yes or no; empty: yes                                                                    |
| Status                                                                           |          | active or draft; empty: active                                                           |
| Description                                                                      |          | `description`                                                                            |
| `Label (cf:key)`                                                                 |          | An active product custom field, checked by its own rules; select options by key or label |

Not in the product schema, so not in the template: minimum stock or reorder level (per location, set in the inventory, 3d), images, more than two packaging levels, stock.

### Checks

Every row goes through the catalog's own rules: SKU and barcode format, text lengths, `mergePackaging` (one base level, factors, amounts, duplicate units and barcodes), activation completeness for active rows, custom field values (`CustomFieldValuesService.check`), and active references. Names of brands, categories, units and tax classes must match an existing active record; **nothing is ever created** for a name that does not.

Amounts are read as decimal text and turned into minor units by string arithmetic; more decimals than the currency allows, signs, currency symbols and thousands separators are refused. Excel's stored doubles are read back with 15 significant digits, so 0.3 stays 0.3. Without `catalog.costs.read` a purchase price makes the row invalid (`COSTS_FORBIDDEN`) and the template has no cost columns. Prices need the company currency (`CURRENCY_REQUIRED`).

### Duplicates

| Case                                  | Behaviour                                                          |
| ------------------------------------- | ------------------------------------------------------------------ |
| SKU of an existing product            | Row rejected (`SKU_EXISTS`); the product is never changed          |
| Same SKU twice in the file (any case) | Every row with it rejected (`DUPLICATE_SKU_IN_FILE`), rows named   |
| Barcode registered in the company     | Row rejected (`BARCODE_TAKEN`), also for barcodes no longer in use |
| Same barcode twice in the file        | Every row with it rejected (`DUPLICATE_BARCODE_IN_FILE`)           |

### Import

- Nothing is created before the confirmation. The confirmation claims the import with one conditional write (`validated` → `importing`, with a two-minute lease), so a repeated or parallel confirmation never starts a second run; it returns the current state.
- Rows are processed in chunks of 50 in the background; the page polls the status. Before each chunk the references are read again, and each row is checked again.
- Each product is created by `ProductService.create`, with its barcodes, audit entry and currency lock, in its own transaction; the row is marked `imported` (with the product id) in that same transaction. A row is therefore never imported twice and a product never exists without its row knowing it.
- A row the catalog refuses at that moment (for example an SKU created meanwhile) becomes `failed` with the reason; the others continue.
- If the run stops (database failure, server restart), the import becomes `failed` (or keeps an expired lease) and confirming again resumes it; imported rows are skipped.
- Audit: `product-import.uploaded`, `.confirmed`, `.completed`, and `product.created` for each product.

### Limits and file safety

- `.xlsx` or `.csv` only, 5 MB, 5 000 data rows (blank rows ignored), 200 columns. The type is decided by content: an `.xlsx` must be a ZIP workbook, a `.csv` must be UTF-8 text and not a ZIP; old `.xls` files are refused.
- XLSX is read without an XML library: no DTD or entity processing (a `DOCTYPE` is refused), no encrypted or ZIP64 files, at most 2 000 entries, and every part inflated with a hard 40 MB limit (zip bombs fail). Formulas are never evaluated; Excel's cached value is the data.
- CSV: comma, semicolon or tab, quotes, a byte order mark. The error report writes every text quoted and defuses `=`, `+`, `-`, `@`, tab and carriage return (formula injection).

### Storage

`product_imports` (one per upload: file name and type, status, totals, problem counters, columns, user, dates, lease) and `product_import_rows` (one per row: number, status, values as read, problems, product). Migration `0009-product-import` creates both with their indexes. No permission change.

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

## Not built in phase 3

Product images (D-33, no storage provider), import of stock, batches or supplier purchases, updating existing products by import, label printing, prescription rules (D-34), branch prices. Transfer approval (Pending Approval, Approved, Rejected), editing a draft transfer (cancel and create again), reservations (the bucket exists, nothing writes it), damage and quarantine moves, stock counts and reconciliation, a ledger check job, PDF and Excel exports, notifications for low stock and expiry (D-36), and the contracts for goods receiving (phase 4) and POS (phase 5).
