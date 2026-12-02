# API

Base path `/api/v1`. Full details: Swagger at `/api/docs`, or `docs/api/openapi.json`. 69 operations.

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

`options` lists the currencies with their decimal places and the time zones that the server accepts.

## Custom fields

| Operation                                                                                          | Access                       |
| -------------------------------------------------------------------------------------------------- | ---------------------------- |
| `GET /tenant/custom-fields/options`, `GET /tenant/custom-fields`, `GET /tenant/custom-fields/{id}` | `customFields.read` (branch) |
| `POST /tenant/custom-fields`, `PUT /tenant/custom-fields/{id}`                                     | `customFields.manage`        |
| `PUT /tenant/custom-fields/{id}/status`, `PUT /tenant/custom-fields/order`                         | `customFields.manage`        |

There is no delete. `PUT /tenant/custom-fields/{id}` refuses key, entity and type. Employees and locations accept an optional `customFields` object on create and update and always return `customFields`; writing them needs the record's own permission. Rules in [PHASE-2D.md](PHASE-2D.md).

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
