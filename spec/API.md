# API

Base path `/api/v1`. Full details: Swagger at `/api/docs`, or `docs/api/openapi.json`. 96 operations.

Access: **Public** = no login, **User** = signed in, **permission** = needs it in the whole selected company, **permission (branch)** = needs it at one location at least, and sees only the permitted ones, **Platform** = needs a platform permission.

## Health

| Operation                               | Access |
| --------------------------------------- | ------ |
| `GET /health/live`, `GET /health/ready` | Public |

## Authentication

| Operation                                             | Purpose                              | Access                      |
| ----------------------------------------------------- | ------------------------------------ | --------------------------- |
| `GET /auth/csrf`                                      | Get the CSRF token                   | Public                      |
| `POST /auth/register`                                 | Create an account                    | Public                      |
| `POST /auth/login`                                    | Sign in                              | Public                      |
| `POST /auth/refresh`                                  | Renew the session                    | Public, with refresh cookie |
| `POST /auth/logout`                                   | Sign out                             | Public, with refresh cookie |
| `GET /auth/me`                                        | Session, company and permissions     | User                        |
| `POST /auth/tenant`                                   | Select or leave a company            | User                        |
| `GET /auth/sessions`                                  | Own sessions                         | User                        |
| `DELETE /auth/sessions`, `DELETE /auth/sessions/{id}` | End all, or one                      | User                        |
| `POST /auth/email/verification`                       | Send a new code                      | User                        |
| `POST /auth/email/verify`                             | Verify the email                     | User                        |
| `POST /auth/password/forgot`                          | Request a reset                      | Public                      |
| `POST /auth/password/reset`                           | Set a new password                   | Public                      |
| `GET /auth/registration`                              | Is self-registration open?           | Public                      |
| `POST /auth/invitations/preview`                      | Company and address of an invitation | Public, with token          |
| `POST /auth/invitations/accept`                       | Create an account and join           | Public, with token          |

## Companies of the user

| Operation                          | Purpose          | Access                           |
| ---------------------------------- | ---------------- | -------------------------------- |
| `GET /tenants`                     | Own companies    | User                             |
| `POST /tenants`                    | Create a company | User, verified email             |
| `POST /tenants/invitations/accept` | Join a company   | User, verified and invited email |

## Selected company

| Operation                                                                                | Access                 |
| ---------------------------------------------------------------------------------------- | ---------------------- |
| `GET /tenant`                                                                            | `tenant.read` (branch) |
| `GET /tenant/members`                                                                    | `members.read`         |
| `PUT /tenant/members/{id}/roles`, `DELETE /tenant/members/{id}`                          | `members.manage`       |
| `GET /tenant/invitations`, `POST /tenant/invitations`, `DELETE /tenant/invitations/{id}` | `invitations.manage`   |
| `GET /tenant/roles`, `GET /tenant/permissions`                                           | `roles.read`           |
| `POST /tenant/roles`, `PUT /tenant/roles/{id}`, `DELETE /tenant/roles/{id}`              | `roles.manage`         |
| `GET /tenant/audit-logs`                                                                 | `audit.read`           |

## Locations and employees

| Operation                                                     | Access                      |
| ------------------------------------------------------------- | --------------------------- |
| `GET /tenant/locations`, `GET /tenant/locations/{id}`         | `locations.read` (branch)   |
| `POST /tenant/locations`, `PUT /tenant/locations/{id}/status` | `locations.manage`          |
| `PUT /tenant/locations/{id}`                                  | `locations.manage` (branch) |
| `GET /tenant/employees`, `GET /tenant/employees/{id}`         | `employees.read` (branch)   |
| `POST /tenant/employees`, `PUT /tenant/employees/{id}`        | `employees.manage` (branch) |
| `PUT /tenant/employees/{id}/login`                            | `members.manage`            |

## Settings

| Operation                                                                     | Access                   |
| ----------------------------------------------------------------------------- | ------------------------ |
| `GET /tenant/settings`, `GET /tenant/settings/options`                        | `settings.read` (branch) |
| `PUT /tenant/settings`                                                        | `settings.manage`        |
| `GET /tenant/tax-classes`, `GET /tenant/settings/numbering`                   | `settings.read` (branch) |
| `POST /tenant/tax-classes`, `PUT /tenant/tax-classes/{id}`                    | `settings.manage`        |
| `PUT /tenant/tax-classes/{id}/status`, `PUT /tenant/tax-classes/{id}/default` | `settings.manage`        |
| `PUT /tenant/settings/numbering/{type}`                                       | `settings.manage`        |

`options` lists the currencies with their decimal places and the time zones that the server accepts. Settings also return `expiryWindows` and the read-only `currencyLocked`; `PUT /tenant/settings` accepts optional `expiryWindows` and refuses another currency once it is locked.

## Custom fields

| Operation                                                                                          | Access                       |
| -------------------------------------------------------------------------------------------------- | ---------------------------- |
| `GET /tenant/custom-fields/options`, `GET /tenant/custom-fields`, `GET /tenant/custom-fields/{id}` | `customFields.read` (branch) |
| `POST /tenant/custom-fields`, `PUT /tenant/custom-fields/{id}`                                     | `customFields.manage`        |
| `PUT /tenant/custom-fields/{id}/status`, `PUT /tenant/custom-fields/order`                         | `customFields.manage`        |

There is no delete. `PUT /tenant/custom-fields/{id}` refuses key, entity and type. Entities with custom fields: employee, location, product, category. Employees and locations accept an optional `customFields` object on create and update and always return `customFields`; writing them needs the record's own permission. Rules in [PHASE-2D.md](PHASE-2D.md).

## Catalog

| Operation                                                                                                                                                      | Access                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `GET /tenant/units`, `GET /tenant/units/{id}`                                                                                                                  | `catalog.read` (branch) |
| `POST /tenant/units`, `PUT /tenant/units/{id}` (name only), `PUT /tenant/units/{id}/status`                                                                    | `catalog.manage`        |
| `GET /tenant/brands` (page, `q`, `status`, sort by name), `GET /tenant/brands/{id}`                                                                            | `catalog.read` (branch) |
| `POST /tenant/brands`, `PUT /tenant/brands/{id}`, `PUT /tenant/brands/{id}/status`                                                                             | `catalog.manage`        |
| `GET /tenant/categories` (all, flat, `status`), `GET /tenant/categories/{id}`                                                                                  | `catalog.read` (branch) |
| `POST /tenant/categories`, `PUT /tenant/categories/{id}` (a new `parentId` moves it), `PUT /tenant/categories/{id}/status`                                     | `catalog.manage`        |
| `GET /tenant/products` (page; `q`, `status`, `categoryId` with subcategories, `brandId`, `dosageForm`, `genericName`; sort by name, sku, createdAt, updatedAt) | `catalog.read` (branch) |
| `GET /tenant/products/options`, `GET /tenant/products/lookup?code=` (barcode, then SKU), `GET /tenant/products/{id}`                                           | `catalog.read` (branch) |
| `POST /tenant/products` (`status` draft or active), `PUT /tenant/products/{id}` (needs `expectedVersion`)                                                      | `catalog.manage`        |
| `PUT /tenant/products/{id}/status` (optional `expectedVersion`), `PUT /tenant/products/bulk-status` (up to 100, all or nothing)                                | `catalog.manage`        |

- Amounts are integers in minor units. A body with any price or cost names its `currency`, which must be the company's.
- `cost` appears in responses only with `catalog.costs.read`; `costsVisible` says whether it was included. Sending `cost` without it gives `403 COSTS_FORBIDDEN`.
- Products accept and return `customFields`; categories too.
- New error codes: `UNIT_CODE_TAKEN`, `UNIT_IN_USE`, `UNIT_LIMIT`, `BRAND_NAME_TAKEN`, `BRAND_IN_USE`, `CATEGORY_NAME_TAKEN`, `CATEGORY_DEPTH`, `CATEGORY_CYCLE`, `CATEGORY_PARENT_INACTIVE`, `CATEGORY_HAS_CHILDREN`, `CATEGORY_IN_USE`, `CATEGORY_LIMIT`, `SKU_TAKEN`, `SKU_INVALID`, `BARCODE_TAKEN`, `PACKAGING_INVALID`, `PACKAGING_LOCKED`, `COSTS_FORBIDDEN`, `VERSION_CONFLICT`, `PRODUCT_INCOMPLETE`, `PRODUCT_REFERENCE_INACTIVE`, `PRODUCT_NAME_REQUIRED`, `INVALID_STATUS_TRANSITION`, `BULK_INVALID`, `BULK_STATUS_REFUSED`, `CURRENCY_REQUIRED`, `CURRENCY_MISMATCH`, `CURRENCY_LOCKED`, `INVALID_EXPIRY_WINDOWS`.

Rules: [PHASE-3.md](PHASE-3.md).

## Inventory

| Operation                                                                                              | Access                                              |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `GET /tenant/inventory/opening-stock` (page, `locationId`), `GET /tenant/inventory/opening-stock/{id}` | `inventory.read` (branch), permitted locations only |
| `POST /tenant/inventory/opening-stock`                                                                 | `inventory.adjust` at that location                 |
| `GET /tenant/batches` (`productId`, `q`, `limit`), earliest expiry first                               | `inventory.read` (branch)                           |

- Quantities are whole numbers of a packaging level; the API stores whole base units.
- `cost` in lines, documents and batches only with `catalog.costs.read` (`costsVisible`).
- `clientRequestId` makes a repeated post return the first document.
- Products return `tracksBatches` and `stockStarted`, and accept an optional `tracksBatches`.
- `PUT /tenant/locations/{id}/status` to inactive now refuses a location with stock (`409 LOCATION_HAS_STOCK`).
- New error codes: `OPENING_STOCK_INVALID` (with `[{ line, code }]`), `BATCH_EXPIRY_MISMATCH`, `BATCH_MANUFACTURING_MISMATCH`, `LOCATION_INACTIVE`, `LOCATION_HAS_STOCK`, `INSUFFICIENT_STOCK`, `TRACKING_LOCKED`.

Phases 3d to 3g (details in [PHASE-3.md](PHASE-3.md)):

| Operation                                                                                                                                       | Access                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `GET /tenant/inventory/overview`, `GET /tenant/inventory/stock`, `GET /tenant/inventory/products/{id}/stock`, `GET /tenant/inventory/movements` | `inventory.read`, permitted locations only        |
| `PUT /tenant/inventory/reorder-levels`                                                                                                          | `inventory.adjust` at that location               |
| `GET /tenant/inventory/adjustment-reasons`, `GET /tenant/inventory/adjustments`, `GET /tenant/inventory/adjustments/{id}`                       | `inventory.read`, permitted locations only        |
| `POST /tenant/inventory/adjustments`                                                                                                            | `inventory.adjust` at that location               |
| `GET /tenant/inventory/transfers`, `GET /tenant/inventory/transfers/{id}`                                                                       | `inventory.read` at the source or the destination |
| `POST /tenant/inventory/transfers`, `POST /tenant/inventory/transfers/{id}/dispatch`, `POST /tenant/inventory/transfers/{id}/cancel`            | `transfers.manage` at the source                  |
| `POST /tenant/inventory/transfers/{id}/receive`                                                                                                 | `transfers.receive` at the destination            |
| `GET /tenant/inventory/reports/{report}`, `GET /tenant/inventory/reports/{report}/export` (CSV)                                                 | `inventory.read`; value columns only with costs   |

- Stock rows, overview, product stock and reports leave `unitCost`, `value` and `totalValue` out without `catalog.costs.read`.
- Balances and movements have a fourth bucket, `inTransit`. Movements return `before` and `after`.
- `PUT /tenant/locations/{id}/status` to inactive also refuses a location with open transfers (`409 LOCATION_HAS_OPEN_TRANSFERS`); stock in transit counts as stock.
- New error codes: `ADJUSTMENT_INVALID`, `TRANSFER_INVALID`, `RECEIPT_INVALID` (all with `[{ line, code }]`), `TRANSFER_FORBIDDEN`, `TRANSFER_CANCELLED`, `TRANSFER_CLOSED`, `TRANSFER_NOT_IN_TRANSIT`, `LOCATION_HAS_OPEN_TRANSFERS`, `REORDER_LEVEL_INVALID`, and `VERSION_CONFLICT` for transfers.
- OpenAPI: 96 to 113 operations, none removed.

## Product import

| Operation                                                                                                                           | Access                        |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `GET /tenant/product-imports/template` (XLSX), `GET /tenant/product-imports`, `GET /tenant/product-imports/{id}`, `GET …/{id}/rows` | `catalog.manage` company-wide |
| `POST /tenant/product-imports` (multipart `file`, .xlsx or .csv, 5 MB), `POST …/{id}/confirm` (`202`), `GET …/{id}/errors` (CSV)    | `catalog.manage` company-wide |

- Purchase prices need `catalog.costs.read`; without it they make the row invalid and the template leaves them out.
- New error codes: `IMPORT_FILE_REQUIRED`, `IMPORT_FILE_TYPE`, `IMPORT_FILE_INVALID`, `IMPORT_TOO_LARGE` (or `413` from the upload limit), `IMPORT_EMPTY`, `IMPORT_TOO_MANY_ROWS`, `IMPORT_COLUMNS_MISSING`, `IMPORT_COLUMNS_DUPLICATE`, `IMPORT_NOTHING_TO_IMPORT`. Row problems are listed per row, not as errors.

## Procurement (phase 4)

Details in [PHASE-4.md](PHASE-4.md).

| Operation                                                                                                                     | Access                                               |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `GET /tenant/suppliers` (`q`, `status`, `city`, page, sort), `GET /tenant/suppliers/{id}`                                     | `suppliers.read` (branch)                            |
| `POST /tenant/suppliers`, `PUT /tenant/suppliers/{id}`, `POST /tenant/suppliers/{id}/status`, `DELETE /tenant/suppliers/{id}` | `suppliers.manage` company-wide                      |
| `GET /tenant/purchase-orders` (`locationId`, `supplierId`, `status`, `number`, `from`, `to`), `GET …/{id}`                    | `procurement.read`, permitted locations only         |
| `POST /tenant/purchase-orders`, `PUT …/{id}`, `POST …/{id}/submit`, `POST …/{id}/cancel`                                      | `purchase-orders.manage` at the location (+ costs)   |
| `GET /tenant/goods-receipts` (`purchaseOrderId`, …), `GET …/{id}`                                                             | `procurement.read`, permitted locations only         |
| `POST /tenant/goods-receipts`                                                                                                 | `goods-receiving.manage` at the order's location     |
| `GET /tenant/supplier-invoices` (`status`, `purchaseOrderId`, …), `GET …/{id}`                                                | `supplier-invoices.read`, permitted locations only   |
| `POST /tenant/supplier-invoices`, `PUT …/{id}`, `POST …/{id}/post`, `POST …/{id}/cancel`                                      | `supplier-invoices.manage` at the location (+ costs) |
| `GET /tenant/purchase-returns` (`reason`, `goodsReceiptId`, …), `GET …/{id}`                                                  | `procurement.read`, permitted locations only         |
| `POST /tenant/purchase-returns`                                                                                               | `purchase-returns.manage` at the receipt's location  |

- Cost fields (unit costs, amounts, totals, values, batch costs) only with `catalog.costs.read`; every document has `costsVisible`.
- `clientRequestId` on orders, receipts, invoices and returns returns the first document when repeated. Updates take `expectedVersion` (`409 VERSION_CONFLICT`).
- Stock movements get two kinds: `purchase-receipt` and `purchase-return`, with documents `goods-receipt` and `purchase-return`.
- New error codes: `SUPPLIER_CODE_TAKEN`, `SUPPLIER_IN_USE`, `SUPPLIER_INACTIVE`, `PURCHASE_ORDER_INVALID`, `PURCHASE_ORDER_NOT_DRAFT`, `PURCHASE_ORDER_CANCELLED`, `PURCHASE_ORDER_CLOSED`, `PURCHASE_ORDER_FORBIDDEN`, `PURCHASE_ORDER_NOT_RECEIVABLE`, `GOODS_RECEIVING_FORBIDDEN`, `RECEIVED_DATE_IN_FUTURE`, `INVOICE_INVALID`, `INVOICE_NUMBER_TAKEN`, `INVOICE_NOT_DRAFT`, `INVOICE_CANCELLED`, `INVOICE_FORBIDDEN`, `RETURN_INVALID`, `PURCHASE_RETURN_FORBIDDEN`, `COSTS_FORBIDDEN`; `RECEIPT_INVALID` is reused. Line problems come as `[{ line, code }]` (line −1 for the document).
- OpenAPI: 120 to 144 operations, none removed.

## Customers, POS and sales (phase 5)

| Operation                                                                                                                                                   | Access                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `GET /tenant/customers` (`q`, `status`), `GET …/{id}`                                                                                                       | `customers.read` at some location                               |
| `POST /tenant/customers`, `PUT …/{id}`, `POST …/{id}/status`                                                                                                | `customers.manage` at some location                             |
| `GET /tenant/pos/products` (`locationId`, `q`), `GET /tenant/pos/lookup` (`locationId`, `code`), `GET /tenant/pos/products/{id}/batches` (`locationId`)     | `pos.access` at that location                                   |
| `GET /tenant/sales` (`locationId`, `customerId`, `cashierId`, `status`, `paymentStatus`, `number`, `customer`, `from`, `to`), `GET …/summary`, `GET …/{id}` | `sales.read`, permitted locations only                          |
| `POST /tenant/sales/preview`, `POST /tenant/sales`                                                                                                          | `sales.create` at the location; discounts need `sales.discount` |
| `POST /tenant/sales/{id}/payments`                                                                                                                          | `sales.payments.manage` at the sale's location                  |
| `POST /tenant/sales/{id}/cancel`                                                                                                                            | `sales.cancel` at the sale's location                           |
| `GET /tenant/sale-returns` (`locationId`, `saleId`, `customerId`, `reason`, `number`, `from`, `to`), `GET …/{id}`                                           | `sales.read`, permitted locations only                          |
| `POST /tenant/sale-returns`                                                                                                                                 | `sales.returns.manage` at the sale's location                   |

- Prices, tax and totals are computed by the server in minor units; the client sends product, level, quantity, batch and discounts only.
- Sale lines carry `cost` only with `catalog.costs.read` (`costsVisible`). Receipts never show costs.
- `clientRequestId` on sales and returns returns the first document when repeated. Payments and cancellation take `expectedVersion` (`409 VERSION_CONFLICT`).
- Stock movements get three kinds: `sale`, `sale-return`, `sale-cancel`, with documents `sale` and `sale-return`.
- New error codes: `CUSTOMER_CODE_TAKEN`, `CUSTOMER_INVALID`, `CUSTOMER_INACTIVE`, `SALE_INVALID`, `DISCOUNT_FORBIDDEN`, `PAYMENT_INVALID`, `PAYMENT_EXCEEDS_BALANCE`, `SALE_CANCELLED`, `SALE_HAS_RETURNS`, `SALE_PAYMENT_FORBIDDEN`, `SALE_CANCEL_FORBIDDEN`, `SALE_RETURN_FORBIDDEN`, `SALE_RETURN_INVALID`, `CANCEL_INVALID`; `INSUFFICIENT_STOCK` and `LOCATION_INACTIVE` are reused. Line problems come as `[{ line, code }]` (line −1 for the document).
- OpenAPI: 144 to 162 operations, none removed.

## Platform

| Operation                                                                                                     | Access                     |
| ------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `GET /platform/tenants`                                                                                       | `platform.tenants.read`    |
| `POST /platform/tenants`, `POST /platform/tenants/{id}/admin-invitation`, `PUT /platform/tenants/{id}/status` | `platform.tenants.manage`  |
| `GET /platform/settings`, `PUT /platform/settings`                                                            | `platform.settings.manage` |
| `GET /platform/audit-logs`                                                                                    | `platform.audit.read`      |

## Rules

- Every write needs `x-csrf-token` and an allowed origin.
- Requests to `/tenant` should send `x-expected-tenant`. A different selected company gives `409 TENANT_MISMATCH`.
- A route without an access rule is closed.
- No `/tenant` route accepts a company id. It always comes from the session.
