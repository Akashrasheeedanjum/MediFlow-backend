# Structure

```text
MediFlow-backend/
├── spec/                     this documentation
├── docs/api/openapi.json     API contract, generated
├── src/
│   ├── main.ts               starts the server
│   ├── bootstrap.ts          HTTP setup, shared with the E2E tests
│   ├── app.module.ts         root module
│   ├── cli.ts                migrate, seed, grant-super-admin
│   ├── openapi-export.ts     writes the API contract
│   ├── api/                  Swagger, health, version path
│   ├── common/               decorators, filter, envelope, pipes, shared DTOs
│   ├── config/               environment variables and their validation
│   ├── core/                 contracts, tenant scope, logging, one-time tokens
│   ├── infrastructure/       database, migrations, base repository, mail (EmailService, providers, templates)
│   └── modules/
│       ├── identity/         users, independent of any company
│       ├── auth/             login, sessions, tokens, CSRF, guards
│       ├── access-control/   roles, permissions, memberships
│       ├── tenancy/          companies, invitations, members, platform administration
│       ├── organization/     locations and employees
│       ├── platform/         platform settings
│       ├── settings/         currency, time zone, tax classes, document numbers
│       ├── custom-fields/    field definitions and the checks of their values
│       ├── catalog/          units, categories, brands, products, barcodes
│       ├── inventory/        batches, stock ledger, opening stock, location guard
│       └── audit/            append-only log
└── test/                     unit, integration, e2e, config, utils
```

Folders that contain only `.gitkeep` are reserved for later.

## Inside a module

| Folder           | Contains                              | May import                   |
| ---------------- | ------------------------------------- | ---------------------------- |
| `domain`         | Entities, rules, repository contracts | No framework, no other layer |
| `application`    | Services                              | Domain                       |
| `infrastructure` | Mongoose schemas and repositories     | Domain, application          |
| `presentation`   | Controllers, DTOs, guards             | Application, domain          |

A module has only the layers it needs. ESLint checks these imports.

## Where do I find …?

| Looking for                           | File                                                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Login rules                           | `src/modules/auth/application/account.service.ts`                                                         |
| Session renewal and company selection | `src/modules/auth/application/session.service.ts`                                                         |
| Check of every request                | `src/modules/auth/presentation/guards/access.guard.ts`                                                    |
| Proof that a company may be accessed  | `src/core/tenancy/tenant-scope.ts`                                                                        |
| Membership check                      | `src/modules/tenancy/application/tenant-access.service.ts`                                                |
| Company filter on every query         | `src/infrastructure/database/repositories/tenant-scoped.repository.ts`                                    |
| Second safety net in the schema       | `src/infrastructure/database/models/tenant-owned.plugin.ts`                                               |
| Permissions and starting roles        | `src/modules/access-control/domain/constants/permission-catalog.ts`                                       |
| Who may grant what                    | `src/modules/tenancy/application/role-policy.ts`                                                          |
| Creating a pharmacy                   | `src/modules/tenancy/application/tenant-provisioning.service.ts`                                          |
| Branch access                         | `src/core/tenancy/location-scope.ts`                                                                      |
| Platform administration               | `src/modules/tenancy/application/platform-tenant.service.ts`                                              |
| Environment variables                 | `src/config/validation/env.schema.ts`                                                                     |
| Migrations                            | `src/infrastructure/database/migrations/migrations.ts`                                                    |
| Tax calculation                       | `src/modules/settings/domain/tax.ts`                                                                      |
| Issuing document numbers              | `src/modules/settings/application/document-number.service.ts`                                             |
| Field types and available entities    | `src/modules/custom-fields/domain/catalog.ts`                                                             |
| Checking custom field values          | `src/modules/custom-fields/domain/values.ts`                                                              |
| Using custom fields in a module       | `src/modules/custom-fields/application/custom-field-values.service.ts`                                    |
| Packaging, SKU and activation rules   | `src/modules/catalog/domain/product.ts`                                                                   |
| Unit conversion                       | `src/modules/catalog/domain/quantity.ts`                                                                  |
| Category tree rules                   | `src/modules/catalog/domain/category.ts`                                                                  |
| Product saving, costs, currency       | `src/modules/catalog/application/product.service.ts`                                                      |
| Currency lock                         | `src/modules/settings/application/currency-lock.service.ts`                                               |
| Data every new company starts with    | `src/core/contracts/tenant-starter-data.ts`                                                               |
| The only writer of stock              | `src/modules/inventory/application/inventory-ledger.ts`                                                   |
| Opening stock                         | `src/modules/inventory/application/opening-stock.service.ts`                                              |
| Location check before deactivation    | `src/modules/inventory/application/stock-location-activity.ts`, `src/core/contracts/location-activity.ts` |
| Stock views, expiry, low stock        | `src/modules/inventory/application/inventory-query.service.ts`, `domain/stock-status.ts`                  |
| Stock adjustments                     | `src/modules/inventory/application/stock-adjustment.service.ts`                                           |
| Stock transfers                       | `src/modules/inventory/application/stock-transfer.service.ts`, `domain/transfer.ts`                       |
| Inventory reports and CSV             | `src/modules/inventory/application/inventory-report.service.ts`, `domain/csv.ts`                          |
