# Roles and Permissions

## Levels

```text
Platform Super Admin        manages the list of companies
 └── Company                Owner, Admin and other roles of one company
      └── Branch            planned: roles limited to branches
```

## Today in the code

### Platform

| Role        | Permissions                                                               |
| ----------- | ------------------------------------------------------------------------- |
| Super Admin | `platform.tenants.read`, `platform.tenants.manage`, `platform.audit.read` |

Granted only on the server with `pnpm admin:grant <email>`, to an existing user with a verified email. It gives no access to a company's internal data.

### Company

| Permission                                | Owner | Admin | Manager | Staff | Viewer |
| ----------------------------------------- | ----- | ----- | ------- | ----- | ------ |
| `tenant.read` View the company            | ✅    | ✅    | ✅      | ✅    | ✅     |
| `members.read` View members               | ✅    | ✅    | ✅      | ✅    |        |
| `members.manage` Change or remove members | ✅    | ✅    |         |       |        |
| `invitations.manage` Invite people        | ✅    | ✅    | ✅      |       |        |
| `roles.read` View roles                   | ✅    | ✅    | ✅      |       |        |
| `roles.manage` Create and edit roles      | ✅    | ✅    |         |       |        |
| `audit.read` View the audit log           | ✅    | ✅    |         |       |        |

These are the starting roles of a new company. Its own copy is data: every role except Owner can be changed, and custom roles can be added.

### Rules that always apply

1. Nobody can give, change or take away more access than they have.
2. Only an owner can make, change or remove an owner.
3. The last owner cannot be removed.
4. The owner role cannot be edited.
5. A company role can never contain a platform permission.
6. Changes take effect on the next request.

## Planned (phase 2b)

The ten agreed roles replace the five above. Custom roles stay.

| Role                | Area                            | Limited to branches |
| ------------------- | ------------------------------- | ------------------- |
| Company Owner       | Everything in the company       | No                  |
| Company Admin       | Everything except owner matters | No                  |
| Branch Manager      | Operations and approvals        | Yes                 |
| Pharmacist          | Sales, catalog, batches         | Yes                 |
| Cashier             | POS and sales                   | Yes                 |
| Inventory Manager   | Stock, batches, transfers       | Yes                 |
| Procurement Manager | Suppliers and purchasing        | Yes                 |
| Accountant          | Financial reports               | No                  |
| Marketing Manager   | Promotions and loyalty          | Yes                 |
| Website Manager     | Online store                    | Yes                 |

The platform role is renamed to Platform Super Admin. The areas and branch limits are a proposal that may still be refined.
