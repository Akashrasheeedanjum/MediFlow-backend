# API

Base path `/api/v1`. Full details: Swagger at `/api/docs`, or `docs/api/openapi.json`. 35 operations.

Access: **Public** = no login, **User** = signed in, **permission** = needs it in the selected company, **Platform** = needs a platform permission.

## Health

| Operation                               | Access |
| --------------------------------------- | ------ |
| `GET /health/live`, `GET /health/ready` | Public |

## Authentication

| Operation                                             | Purpose                          | Access                      |
| ----------------------------------------------------- | -------------------------------- | --------------------------- |
| `GET /auth/csrf`                                      | Get the CSRF token               | Public                      |
| `POST /auth/register`                                 | Create an account                | Public                      |
| `POST /auth/login`                                    | Sign in                          | Public                      |
| `POST /auth/refresh`                                  | Renew the session                | Public, with refresh cookie |
| `POST /auth/logout`                                   | Sign out                         | Public, with refresh cookie |
| `GET /auth/me`                                        | Session, company and permissions | User                        |
| `POST /auth/tenant`                                   | Select or leave a company        | User                        |
| `GET /auth/sessions`                                  | Own sessions                     | User                        |
| `DELETE /auth/sessions`, `DELETE /auth/sessions/{id}` | End all, or one                  | User                        |
| `POST /auth/email/verification`                       | Send a new code                  | User                        |
| `POST /auth/email/verify`                             | Verify the email                 | User                        |
| `POST /auth/password/forgot`                          | Request a reset                  | Public                      |
| `POST /auth/password/reset`                           | Set a new password               | Public                      |

## Companies of the user

| Operation                          | Purpose          | Access                           |
| ---------------------------------- | ---------------- | -------------------------------- |
| `GET /tenants`                     | Own companies    | User                             |
| `POST /tenants`                    | Create a company | User, verified email             |
| `POST /tenants/invitations/accept` | Join a company   | User, verified and invited email |

## Selected company

| Operation                                                                                | Access               |
| ---------------------------------------------------------------------------------------- | -------------------- |
| `GET /tenant`                                                                            | `tenant.read`        |
| `GET /tenant/members`                                                                    | `members.read`       |
| `PUT /tenant/members/{id}/roles`, `DELETE /tenant/members/{id}`                          | `members.manage`     |
| `GET /tenant/invitations`, `POST /tenant/invitations`, `DELETE /tenant/invitations/{id}` | `invitations.manage` |
| `GET /tenant/roles`, `GET /tenant/permissions`                                           | `roles.read`         |
| `POST /tenant/roles`, `PUT /tenant/roles/{id}`, `DELETE /tenant/roles/{id}`              | `roles.manage`       |
| `GET /tenant/audit-logs`                                                                 | `audit.read`         |

## Platform

| Operation                           | Access                    |
| ----------------------------------- | ------------------------- |
| `GET /platform/tenants`             | `platform.tenants.read`   |
| `PUT /platform/tenants/{id}/status` | `platform.tenants.manage` |
| `GET /platform/audit-logs`          | `platform.audit.read`     |

## Rules

- Every write needs `x-csrf-token` and an allowed origin.
- Requests to `/tenant` should send `x-expected-tenant`. A different selected company gives `409 TENANT_MISMATCH`.
- A route without an access rule is closed.
- No `/tenant` route accepts a company id. It always comes from the session.
