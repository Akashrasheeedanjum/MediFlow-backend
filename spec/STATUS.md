# Status

Last updated: 2026-12-02, after phase 2d.

## Legend

✅ done and tested · 🟡 partly done · ⬜ not started

## Modules

| Module                                 | State | Done                                                                                          | Missing                                      |
| -------------------------------------- | ----- | --------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Foundation                             | ✅    | Configuration, logging, errors, health, API contract, MongoDB, transactions, migrations       |                                              |
| Authentication                         | ✅    | Register, login, logout, refresh rotation, sessions, email verification, password reset, CSRF | Email provider                               |
| Tenant isolation                       | ✅    | Tenant scope, scoped repositories, schema guard, check for stale tabs                         |                                              |
| Companies                              | 🟡    | Create by platform or by owner, approval, select, invitations, members                        | Profile, branding, licence, onboarding steps |
| Roles and permissions                  | ✅    | Ten default roles, custom roles, roles per branch, privilege checks, last-owner protection    | Permissions of later modules                 |
| Platform administration                | ✅    | Create a pharmacy and invite its admin, approve, suspend, reactivate, settings, audit log     |                                              |
| Audit                                  | ✅    | Append-only log per company and for the platform                                              | Retention rule                               |
| Branches and warehouses                | ✅    | Locations with types, details, hours, status, branch access                                   | Branch isolation of later records            |
| Employees                              | ✅    | Records with or without a login, limited by branch                                            |                                              |
| Settings core                          | ✅    | Currency, time zone, tax included or added, rounding, tax classes, document numbers           | Price, inventory and POS settings            |
| Files, notifications, background jobs  | 🟡    | Contracts for mail and file storage                                                           | Providers, notifications, jobs               |
| Custom fields                          | ✅    | Twelve types, rules, options, order, deactivation, values on employees and locations          | Form builder, filters, unique values         |
| Catalog, inventory, batches, transfers | ⬜    |                                                                                               | Everything                                   |
| Suppliers, purchasing, receiving       | ⬜    |                                                                                               | Everything                                   |
| POS, sales, customers, returns         | ⬜    |                                                                                               | Everything                                   |
| Promotions, loyalty, online store      | ⬜    |                                                                                               | Everything                                   |
| Dashboard, reports                     | ⬜    |                                                                                               | Everything                                   |

## Who can do what today

| Action                                  | Possible today                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------- |
| Create a pharmacy                       | Platform Admin. Owners themselves only when self-registration is switched on          |
| Assign the first Pharmacy Admin         | Platform Admin, by invitation, until the admin has joined                             |
| Add people to a pharmacy                | Its own members with that permission, never the platform                              |
| Suspend, reactivate, approve a pharmacy | Platform Admin                                                                        |
| See a pharmacy's internal data          | Its members only                                                                      |
| Create branches, warehouses, employees  | Its members with that permission                                                      |
| Become Platform Admin                   | `pnpm admin:create` or `pnpm admin:grant` on the server; never a member of a pharmacy |

Roles in detail: [ROLES.md](ROLES.md).

## Known limitations

- Outside development no email is sent. In development, messages are files in `.mail/`.
- Rate limiting counts in memory, so it is per server instance.
- Reports and bulk imports need an extension of the tenant schema guard, which blocks joins and bulk writes.
- Audit logs are kept forever until a retention rule is decided.
- A required custom field added later makes the next edit of an older record fail until the value is given, also for API clients that do not send `customFields`. Status-only operations are not affected.
- Lists cannot be filtered or sorted by custom fields yet.
- Cookies and HTTPS have not been tested on real domains.

## Tests

Last run: unit 112, integration 344, E2E 195, all passed. They use a temporary local database. Migrations 0002 to 0004 and the seed have been applied to the development database on Atlas.
