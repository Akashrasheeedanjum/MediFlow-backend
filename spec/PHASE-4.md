# Phase 4: Suppliers and purchasing

State: built and tested with focused runs (2026-12-03). Migration 0010 is **not applied** to any shared database. Payments and supplier opening balances are not built (no accounts module).

Module: `src/modules/procurement` (domain, application, infrastructure, presentation). It reuses the inventory ledger, batches, document numbers, settings and catalog services; it adds no new way to write stock.

## Flow

```text
Supplier ── Purchase order (draft → submitted → partially received → received; cancel)
                 │
                 ├── Goods received note (GRN), one or many, posted once → stock + (purchase-receipt)
                 │        │
                 │        ├── Purchase return, posted once → stock − (purchase-return), same batch
                 │        └── Supplier invoice (draft → posted; cancel), quantities ≤ received − invoiced
```

## Suppliers

- Company-owned (`suppliers`), unique `code` per company (upper case, `A-Z 0-9 _ -`, up to 20, cannot change). Name, contact, phone, email, address, city, tax number, payment terms 0–365 days, notes, status, version.
- List with search (name, code, contact, phone), status filter, sort and pages. Detail shows the purchase history (orders, receipts, invoices, returns).
- Delete only when no purchase order refers to the supplier (`409 SUPPLIER_IN_USE`); otherwise deactivate. The delete first writes the supplier, so it conflicts with an order being created at the same time.
- Inactive suppliers cannot get new orders (`SUPPLIER_INACTIVE`); every document keeps a snapshot of the supplier (code, name, phone, email, tax number).

## Purchase orders

- Header: supplier, receiving location (active, permitted), order date, optional expected date (not before the order date), currency (the company's, locked by the currency lock), note.
- Lines (1–200): product and a purchasable, active packaging level; whole quantity; unit cost per packaging unit; discount (minor units); tax rate in basis points (0–10 000). Gross, net, tax (rounded half away from zero) and total per line, totals per order; all integers in minor units. Snapshots of SKU, name, unit, factor, base unit and `tracksBatches`. One line per product and level.
- **Draft**: editable (`expectedVersion`), no stock effect. **Submit** re-checks every line, locks the levels used (R5, also the base level, because receipts may be in base units) and freezes the order. Submitting twice returns the submitted order.
- **Cancel** from draft, submitted or partially received; received goods stay in stock. A fully received order cannot be cancelled (`PURCHASE_ORDER_CLOSED`).
- Creating needs costs (`catalog.costs.read`, otherwise `403 COSTS_FORBIDDEN`), because lines carry costs.
- `clientRequestId` makes a repeated create return the first order.

## Goods received notes

- Against a submitted or partially received order (`PURCHASE_ORDER_NOT_RECEIVABLE`), at its location, by a member with `goods-receiving.manage` there. Received date not in the future (company time zone).
- Each line names an order line, a level (the ordered one or the base level) and a whole quantity; the sum per order line, in base units, may not exceed what remains (`OVER_RECEIPT`). Several lines per order line receive several batches.
- Batch products need batch number and expiry (not expired); manufacturing date optional, not after expiry or in the future. An existing batch must match its dates (`BATCH_EXPIRY_MISMATCH`). Products without batches refuse batch data.
- In **one transaction**: GRN number from the `goods-receipt` series (`GRN-MAIN-000001`), the GRN, the order's received quantities and status updated with a version filter, and `InventoryLedger.apply('purchase-receipt')` adding `available` per batch with the actual cost (line net ÷ base quantity). Then the audit entry.
- Idempotent: the same `clientRequestId` returns the first GRN. Two receipts racing on one order: one wins the version filter, the other is retried and then sees what remains.
- Posted GRNs never change. Errors are corrected with a purchase return or a stock adjustment.

## Supplier invoices

- Against one order, listing GRN lines with whole base quantities up to what is received and not yet invoiced (`OVER_INVOICED`). Amount per line optional (empty = value at order cost, kept as `expectedAmount` for comparison), tax per line, discount on the invoice, totals in minor units.
- Invoice number unique per supplier and company among invoices that are not cancelled (`409 INVOICE_NUMBER_TAKEN`; index on `activeKey`, cleared on cancel).
- Due date defaults to invoice date + supplier payment terms.
- **Draft** editable; **post** re-checks and counts the quantities on the GRN lines (`invoiced`, version filter); **cancel** a draft or posted invoice (posted gives its quantities back).
- Payments: `paymentStatus` is always `unpaid`, `paidAmount` 0. There is no payment endpoint: payments need an accounts module (out of scope).

## Purchase returns

- From one GRN, at its location, with `purchase-returns.manage` there. Reason from a fixed list; `other` needs a note. Return date not in the future and not before the receipt.
- Lines name GRN lines and whole base quantities up to received − already returned (`OVER_RETURN`). The stock leaves the same batch: `InventoryLedger.apply('purchase-return')` decreases `available`; not enough stock fails with `INSUFFICIENT_STOCK` and nothing is saved.
- One transaction: PRT number, the return, the GRN's `returned` quantities (version filter), the ledger. `clientRequestId` makes it repeat-safe.

## Costs

- Every response carries `costsVisible`. Without `catalog.costs.read`, unit costs, line amounts, totals, values and batch costs are left out of the JSON entirely.
- Purchasing never changes product prices or the product's own cost. Actual purchase cost is stored on the GRN lines, the batches and the ledger movements.

## Permissions (migration 0010)

| Permission                 | Allows                                                   | Level         |
| -------------------------- | -------------------------------------------------------- | ------------- |
| `suppliers.read`           | View suppliers                                           | branch        |
| `suppliers.manage`         | Create, edit, (de)activate, delete suppliers             | company-wide  |
| `procurement.read`         | View orders, receipts and returns at permitted locations | branch        |
| `purchase-orders.manage`   | Create, edit, submit, cancel orders at that location     | at a location |
| `goods-receiving.manage`   | Post receipts at that location                           | at a location |
| `supplier-invoices.read`   | View invoices at permitted locations                     | branch        |
| `supplier-invoices.manage` | Create, edit, post, cancel invoices at that location     | at a location |
| `purchase-returns.manage`  | Post returns at that location                            | at a location |

Starting roles: Owner and Company Admin get all; Procurement Manager all; Branch Manager `suppliers.read`, `procurement.read`, `goods-receiving.manage`; Inventory Manager the same and `purchase-returns.manage`; Accountant `suppliers.read`, `procurement.read`, `supplier-invoices.read`, `supplier-invoices.manage`. Pharmacist, Cashier, Marketing and Website Manager get none. Platform roles get none. Migration 0010 adds them with `$addToSet` to company roles by key only; custom roles are untouched. The permission catalog itself is synced by `pnpm db:seed` (not run).

## Collections (migration 0010)

`suppliers`, `purchase_orders`, `goods_receipts`, `supplier_invoices`, `purchase_returns`. All tenant-owned; unique indexes start with `tenantId` (`code`, `number`, partial `clientRequestId`, invoice `supplierId + activeKey`). Lists are indexed by location, supplier, status and date.

## Known limitations

- No payments, opening balances or supplier ledger.
- No approval workflow, no bulk import, no e-mailing orders.
- The supplier select in forms loads at most 100 suppliers; the "choose an order or receipt" pickers load at most 100 per status.
- Open purchase orders do not block deactivating their receiving location; receiving then fails with `LOCATION_INACTIVE`.
- Invoices compare amounts with order cost but do not post price variances anywhere (no accounting).
