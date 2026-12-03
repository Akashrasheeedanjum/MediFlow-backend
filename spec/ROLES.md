# Roles and Permissions

## Levels

```text
Platform Super Admin        manages the list of companies
 └── Company                Owner, Admin and other roles of one company
      └── Branch            roles assigned at one branch or warehouse only
```

## Platform

| Role                 | Permissions                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| Platform Super Admin | `platform.tenants.read`, `platform.tenants.manage`, `platform.settings.manage`, `platform.audit.read` |

Created on the server with `pnpm admin:create <email> "<name>"`, or granted to an existing verified account with `pnpm admin:grant <email>`. A member of a company cannot become one, and a platform account cannot join a company.

## Company

| Permission                                       | Owner | Company Admin | Branch Manager | Other roles |
| ------------------------------------------------ | ----- | ------------- | -------------- | ----------- |
| `tenant.read` View the company                   | ✅    | ✅            | ✅             | ✅          |
| `locations.read` View branches and warehouses    | ✅    | ✅            | ✅             | ✅          |
| `locations.manage` Create, edit, deactivate them | ✅    | ✅            |                |             |
| `employees.read`, `employees.manage`             | ✅    | ✅            | ✅             |             |
| `members.read`, `members.manage`                 | ✅    | ✅            |                |             |
| `invitations.manage`                             | ✅    | ✅            |                |             |
| `roles.read`, `roles.manage`                     | ✅    | ✅            |                |             |
| `audit.read`                                     | ✅    | ✅            |                |             |
| `settings.read` Currency, tax, document numbers  | ✅    | ✅            | ✅             | ✅          |
| `settings.manage` Change them                    | ✅    | ✅            |                |             |
| `customFields.read` View field definitions       | ✅    | ✅            | ✅             | ✅          |
| `customFields.manage` Change definitions         | ✅    | ✅            |                |             |

Catalog (phase 3a/3b):

| Permission                                              | Owner | Admin | Branch Mgr | Pharmacist | Cashier | Inventory Mgr | Procurement | Accountant | Marketing | Website |
| ------------------------------------------------------- | ----- | ----- | ---------- | ---------- | ------- | ------------- | ----------- | ---------- | --------- | ------- |
| `catalog.read` View products, categories, brands, units | ✅    | ✅    | ✅         | ✅         | ✅      | ✅            | ✅          | ✅         | ✅        | ✅      |
| `catalog.manage` Change them, company-wide only         | ✅    | ✅    |            | ✅         |         | ✅            |             |            |           |         |
| `catalog.costs.read` See and enter costs                | ✅    | ✅    | ✅         |            |         | ✅            | ✅          | ✅         |           |         |

A pharmacist or inventory manager assigned to one branch only reads the catalog, because a change affects every branch.

Inventory (phase 3c):

| Permission                                   | Owner | Admin | Branch Mgr | Pharmacist | Cashier | Inventory Mgr | Procurement | Accountant | Marketing | Website |
| -------------------------------------------- | ----- | ----- | ---------- | ---------- | ------- | ------------- | ----------- | ---------- | --------- | ------- |
| `inventory.read` Stock documents and batches | ✅    | ✅    | ✅         | ✅         | ✅      | ✅            | ✅          | ✅         |           |         |
| `inventory.adjust` Post opening stock        | ✅    | ✅    | ✅         |            |         | ✅            |             |            |           |         |

Both work per location: a branch manager posts and reads only at the own branches.

Inventory (phases 3d to 3g, migration 0008):

| Permission                                            | Owner | Admin | Branch Mgr | Pharmacist | Cashier | Inventory Mgr | Procurement | Accountant | Marketing | Website |
| ----------------------------------------------------- | ----- | ----- | ---------- | ---------- | ------- | ------------- | ----------- | ---------- | --------- | ------- |
| `inventory.read` Stock, movements, documents, reports | ✅    | ✅    | ✅         | ✅         | ✅      | ✅            | ✅          | ✅         |           |         |
| `inventory.adjust` Adjustments, reorder levels        | ✅    | ✅    | ✅         |            |         | ✅            |             |            |           |         |
| `transfers.manage` Create, dispatch, cancel           | ✅    | ✅    | ✅         |            |         | ✅            |             |            |           |         |
| `transfers.receive` Receive                           | ✅    | ✅    | ✅         | ✅         |         | ✅            |             |            |           |         |

Transfers need `transfers.manage` at the source and `transfers.receive` at the destination. Stock values in views, reports and exports need `catalog.costs.read`. Custom roles get none of these automatically.

Procurement (phase 4, migration 0010):

| Permission                                      | Owner | Admin | Branch Mgr | Pharmacist | Cashier | Inventory Mgr | Procurement | Accountant | Marketing | Website |
| ----------------------------------------------- | ----- | ----- | ---------- | ---------- | ------- | ------------- | ----------- | ---------- | --------- | ------- |
| `suppliers.read` View suppliers                 | ✅    | ✅    | ✅         |            |         | ✅            | ✅          | ✅         |           |         |
| `suppliers.manage` Change them, company-wide    | ✅    | ✅    |            |            |         |               | ✅          |            |           |         |
| `procurement.read` Orders, receipts, returns    | ✅    | ✅    | ✅         |            |         | ✅            | ✅          | ✅         |           |         |
| `purchase-orders.manage` Create, submit, cancel | ✅    | ✅    |            |            |         |               | ✅          |            |           |         |
| `goods-receiving.manage` Receive goods          | ✅    | ✅    | ✅         |            |         | ✅            | ✅          |            |           |         |
| `supplier-invoices.read` View invoices          | ✅    | ✅    |            |            |         |               | ✅          | ✅         |           |         |
| `supplier-invoices.manage` Record, post, cancel | ✅    | ✅    |            |            |         |               | ✅          | ✅         |           |         |
| `purchase-returns.manage` Return goods          | ✅    | ✅    |            |            |         | ✅            | ✅          |            |           |         |

All except `suppliers.manage` work per location. Costs on purchase documents need `catalog.costs.read`. Platform roles and custom roles get none of these.

Sales (phase 5, migration 0011):

| Permission                                    | Owner | Admin | Branch Mgr | Pharmacist | Cashier | Inventory Mgr | Procurement | Accountant | Marketing | Website |
| --------------------------------------------- | ----- | ----- | ---------- | ---------- | ------- | ------------- | ----------- | ---------- | --------- | ------- |
| `customers.read` View customers               | ✅    | ✅    | ✅         | ✅         | ✅      |               |             | ✅         |           |         |
| `customers.manage` Create, edit, deactivate   | ✅    | ✅    | ✅         | ✅         | ✅      |               |             |            |           |         |
| `pos.access` Use the point of sale            | ✅    | ✅    | ✅         | ✅         | ✅      |               |             |            |           |         |
| `sales.read` View sales, returns, summaries   | ✅    | ✅    | ✅         | ✅         | ✅      | ✅            |             | ✅         |           |         |
| `sales.create` Post sales                     | ✅    | ✅    | ✅         | ✅         | ✅      |               |             |            |           |         |
| `sales.discount` Give discounts               | ✅    | ✅    | ✅         |            |         |               |             |            |           |         |
| `sales.payments.manage` Record later payments | ✅    | ✅    | ✅         | ✅         | ✅      |               |             |            |           |         |
| `sales.returns.manage` Post sales returns     | ✅    | ✅    | ✅         |            |         | ✅            |             |            |           |         |
| `sales.cancel` Cancel sales                   | ✅    | ✅    | ✅         |            |         |               |             |            |           |         |

All work per location. Batch costs on sale lines need `catalog.costs.read`. Platform roles and custom roles get none of these.

Other roles: Pharmacist, Cashier, Inventory Manager, Procurement Manager, Accountant, Marketing Manager, Website Manager. They get their own permissions together with their modules. Migration 0005 gave the starting roles of existing companies the catalog permissions above; custom roles were not changed.

These are starting roles. A company's own copy is data: every role except Owner can be changed, and custom roles can be added. Companies that existed before phase 2b keep their old roles in addition.

## Whole company or single branch

A role is assigned for the whole company or for one location. One person can have different roles at different locations.

| Needs the permission company-wide      | Works with the permission at a branch |
| -------------------------------------- | ------------------------------------- |
| Members, invitations, roles, audit log | View the company                      |
| Change settings                        | View settings                         |
| Change custom field definitions        | View custom field definitions         |
| Change the catalog                     | View the catalog, and costs           |
| Create or deactivate a location        | View and edit the branches concerned  |
| Link an employee to a login            | View, create and edit employees there |

## Rules that always apply

1. Nobody can give, change or take away more access than they have at that place.
2. Only an owner can make, change or remove an owner. Owners are always company-wide.
3. The last owner cannot be removed.
4. The owner role cannot be edited.
5. A company role can never contain a platform permission.
6. Changes take effect on the next request. Roles at inactive locations give nothing.
