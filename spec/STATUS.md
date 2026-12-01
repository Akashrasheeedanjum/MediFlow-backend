# Status

Last updated: 2026-12-01, after phase 2a.

## Legend

✅ done and tested · 🟡 partly done · ⬜ not started

## Modules

| Module                                 | State | Done                                                                                          | Missing                                                 |
| -------------------------------------- | ----- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Foundation                             | ✅    | Configuration, logging, errors, health, API contract, MongoDB, transactions, migrations       |                                                         |
| Authentication                         | ✅    | Register, login, logout, refresh rotation, sessions, email verification, password reset, CSRF | Email provider                                          |
| Tenant isolation                       | ✅    | Tenant scope, scoped repositories, schema guard, check for stale tabs                         |                                                         |
| Companies                              | 🟡    | Create, list own, select, invitations, members                                                | Profile, branding, licence, onboarding steps, approval  |
| Roles and permissions                  | 🟡    | Roles as data, custom roles, privilege checks, last-owner protection                          | The ten agreed default roles, branch scope              |
| Platform administration                | 🟡    | List companies, suspend, reactivate, audit log                                                | Create a company and its first admin, approve companies |
| Audit                                  | ✅    | Append-only log per company and for the platform                                              | Retention rule                                          |
| Branches and warehouses                | ⬜    |                                                                                               | Everything, including branch isolation                  |
| Employees                              | ⬜    |                                                                                               | Everything                                              |
| Settings (tax, pricing, numbering)     | ⬜    |                                                                                               | Everything                                              |
| Files, notifications, background jobs  | ⬜    |                                                                                               | Everything                                              |
| Custom fields                          | ⬜    |                                                                                               | Everything                                              |
| Catalog, inventory, batches, transfers | ⬜    |                                                                                               | Everything                                              |
| Suppliers, purchasing, receiving       | ⬜    |                                                                                               | Everything                                              |
| POS, sales, customers, returns         | ⬜    |                                                                                               | Everything                                              |
| Promotions, loyalty, online store      | ⬜    |                                                                                               | Everything                                              |
| Dashboard, reports                     | ⬜    |                                                                                               | Everything                                              |

## Who can do what today

| Action                            | Possible today                                        |
| --------------------------------- | ----------------------------------------------------- |
| Create a company                  | Any user with a verified email, who becomes its owner |
| Create a company for someone else | Nobody. A platform admin cannot do this yet           |
| Suspend or reactivate a company   | Platform Super Admin                                  |
| See a company's internal data     | Its members only. A Platform Super Admin cannot       |
| Become Platform Super Admin       | Only with `pnpm admin:grant <email>` on the server    |
| Add people to a company           | Invitation by a member with that permission           |

Roles in detail: [ROLES.md](ROLES.md).

## Known limitations

- Outside development no email is sent. In development, messages are files in `.mail/`.
- Rate limiting counts in memory, so it is per server instance.
- Reports and bulk imports need an extension of the tenant schema guard, which blocks joins and bulk writes.
- Audit logs are kept forever until a retention rule is decided.
- Cookies and HTTPS have not been tested on real domains.

## Tests

Last run: unit 25, integration 113, E2E 80, all passed. They use a temporary local database. On Atlas only the connection, migration, seed, a read transaction and health were checked.
