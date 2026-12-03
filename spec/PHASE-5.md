# Phase 5: POS and sales

State: built and tested with focused runs (2026-12-03). Migration 0011 is **not applied** to any shared database. No payment gateway: card and bank transfer are recorded by hand.

Module: `src/modules/sales` (domain, application, infrastructure, presentation). It reuses the inventory ledger, batches, balances, document numbers, settings, tax classes and catalog. It adds no new way to write stock: every stock change of a sale, return or cancellation goes through `InventoryLedger.apply` in the same transaction as the document.

## Flow

```text
Customer (optional; walk-in sales have none)
   │
POS: branch → search / scan → cart (level, batch FEFO, quantity, discounts) → preview → pay → post
   │
Sale (completed; payment status unpaid → partially paid → paid)  ── stock − (sale)
   ├── more payments later
   ├── Sales return(s), posted once ── stock + (sale-return): resellable → available, damaged → damaged
   └── Cancel (only without returns) ── stock + (sale-cancel), money taken recorded as refund
```

## Customers

- Company-owned (`customers`), unique `code` per company (upper case, `A-Z 0-9 _ -`, up to 20, cannot change). Name, phone, email, address, city, tax number, notes, status, version.
- List with search (name, code, phone), status filter, pages. Never deleted: deactivated instead. Inactive customers cannot be chosen for a new sale (`CUSTOMER_INACTIVE`); their past sales are unchanged.
- Posting a sale writes the customer (`touch`), so it conflicts with a concurrent deactivation.
- Every sale and return keeps a customer snapshot (code, name, phone, email, tax number). History and totals of a customer come from `GET /tenant/sales?customerId=` and `GET /tenant/sales/summary?customerId=`.

## Point of sale

- `GET /tenant/pos/products?locationId&q`: active products whose name, generic name or SKU matches, with their active sellable levels that have a price, the tax rate (product class, else the default class, else 0) and the available stock at the branch in base units, without expired batches.
- `GET /tenant/pos/lookup?locationId&code`: exact barcode or SKU (keyboard-wedge scanners end with Enter); returns the product and the scanned level.
- `GET /tenant/pos/products/{id}/batches?locationId`: batches with stock at the branch, unexpired first by soonest expiry (FEFO), each with `expired`.
- All need `pos.access` at that branch.

## Sales

- `POST /tenant/sales/preview` prices the cart exactly as posting would, without saving; `POST /tenant/sales` posts. Both need `sales.create` at an active branch (404 at a branch the user may not sell at, `LOCATION_INACTIVE` when inactive).
- Lines (1–200): product (active), level (active, sellable, priced), whole quantity, batch (required for batch products, refused for others, not expired, at the branch), line discount. One line per product, level and batch (`DUPLICATE_LINE`).
- Prices and tax are taken from the catalog and settings at posting, never from the client. Discounts need `sales.discount` at the branch (`DISCOUNT_FORBIDDEN`); a line discount cannot exceed the line, a sale discount cannot exceed the lines after their discounts. The sale discount is spread over lines by largest remainder.
- Tax: per line or per document (`taxRounding`), prices including or excluding tax (`pricesIncludeTax`). All amounts integers in minor units (BigInt where products could overflow).
- Stock is checked per product and batch before posting and again by the ledger (`INSUFFICIENT_STOCK` with the line indexes). Nothing is saved when any line fails.
- In **one transaction**: number from the `sale` series (`SAL-MAIN-000001`), the sale with snapshots (product, SKU, unit, factor, batch, expiry, price, tax rate, batch cost), and `InventoryLedger.apply('sale')` taking `available`. Then the audit entry.
- `clientRequestId` makes a repeated or parallel post return the first sale.
- A posted sale is never edited. Its only changes are payments, returns and cancellation, each with `expectedVersion` (`409 VERSION_CONFLICT`).
- Batch costs are stored on lines and shown only with `catalog.costs.read`.

## Payments

- Methods: cash, card, bank transfer, other. Several per sale, at posting or later (`POST /tenant/sales/{id}/payments`, `sales.payments.manage` at the branch).
- Payments may not exceed what is still owed (`PAYMENT_EXCEEDS_BALANCE`). Change for cash is worked out by the POS screen; only the amount kept is recorded.
- Payment status: `unpaid`, `partially_paid`, `paid`, from `total − returnedAmount − paidAmount`.
- Refunds are payment entries of kind `refund` and reduce `paidAmount`.

## Sales returns

- Against a completed sale, by `sales.returns.manage` at its branch. Reason (customer request, damaged, expired, wrong item, adverse reaction, other; a note is required for other). Date not in the future, not before the sale.
- Per line: base units, at most sold minus returned (`OVER_RETURN`); always the same batch as sold. Condition `resellable` goes back to `available`, `damaged` to the `damaged` bucket and is never sellable. An expired batch can only come back as damaged.
- Value: the line total in proportion, with the exact remainder on the last units, so a full return credits exactly the line total.
- Refund optional, at most what was paid beyond what is still owed after the return (`REFUND_TOO_HIGH`).
- In one transaction: number from the `sale-return` series (`SRT-MAIN-000001`), the return, the sale updated with a version filter (returned quantities and values, `returnedAmount`, refund, payment status), and `InventoryLedger.apply('sale-return')`. Idempotent by `clientRequestId`.

## Cancellation

- `POST /tenant/sales/{id}/cancel` with a reason, by `sales.cancel` at the branch. Only a completed sale without returns (`SALE_HAS_RETURNS`, `SALE_CANCELLED`).
- Money taken is recorded as one refund with the given method; `paidAmount` becomes 0. `InventoryLedger.apply('sale-cancel')` puts every line back to `available` in its batch. The sale stays in the history as `cancelled`.

## Lists and summaries

- `GET /tenant/sales` filters: branch, customer, cashier, status, payment status, number, customer name or phone, date range. Only branches with `sales.read`.
- `GET /tenant/sales/summary`: count, cancelled, subtotal, discount, tax, total, returned, net, paid, outstanding; by day (sale date) and by payment method (payments and refunds).
- `GET /tenant/sale-returns`: branch, sale, customer, reason, number, dates.

## Permissions

| Permission              | Meaning                                  |
| ----------------------- | ---------------------------------------- |
| `customers.read`        | View customers and their history         |
| `customers.manage`      | Create, edit, deactivate customers       |
| `pos.access`            | Use the point of sale screens            |
| `sales.read`            | View sales, receipts, returns, summaries |
| `sales.create`          | Post sales                               |
| `sales.discount`        | Give line and sale discounts             |
| `sales.payments.manage` | Record later payments                    |
| `sales.returns.manage`  | Post sales returns                       |
| `sales.cancel`          | Cancel sales                             |

All work per location. Grants in [ROLES.md](ROLES.md).

## Migration 0011

Creates `customers`, `sales`, `sale_returns` and their indexes (all starting with `tenantId`; unique number, partial unique `clientRequestId`, location, customer, cashier, payment status and date indexes) and grants the permissions above to starting roles by role key with `$addToSet`. Custom roles are untouched. Idempotent. **Not applied anywhere.**

## Tests (focused)

- `test/unit/sales.spec.ts` (6): discount allocation, tax on top, tax included and document rounding, discount limits, return values, payment status.
- `test/integration/sales.int-spec.ts` (11): customer isolation and inactive customers; checkout with ledger deduction and totals; FEFO order; insufficient stock and batch errors with nothing saved; discount permission and limits; selling at another branch refused; idempotent parallel checkout; partial and full payments, version conflict, summary; return limits, values, damaged bucket, refund limits, full return; return permission and expired batch must be damaged; cancellation with refund; costs hidden, branch and company isolation; migration 0011 idempotency and grants.
- Reran `database` and `phase-2b` (template test now also runs 0011).

## Not built (out of scope)

Payment gateways, accounting, loyalty, prescriptions, approvals, e-commerce, configurable return policy text, editing posted sales, exchanges as one document (return then sell again).
