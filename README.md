# MediFlow Backend

Multi-tenant SaaS API built with NestJS 12, TypeScript 6, MongoDB and Mongoose. It provides the foundation only: database access, authentication, tenant isolation, authorization and the API contract. It has no business modules.

**Specification, status, roles and work log: [spec/](spec/README.md).**

## Getting started

Requires Node.js 24.9 or later (24.15 or later recommended, because Nest generators expect it), pnpm, and a MongoDB replica set such as any Atlas cluster.

```bash
pnpm install
cp .env.example .env.development     # then replace every placeholder
pnpm build
pnpm db:migrate
pnpm db:seed
pnpm start:dev
```

|                             | URL                                           |
| --------------------------- | --------------------------------------------- |
| API                         | `http://localhost:4000/api/v1`                |
| Swagger (not in production) | `http://localhost:4000/api/docs`              |
| Liveness / readiness        | `/api/v1/health/live`, `/api/v1/health/ready` |

| Command                                      | Purpose                                                   |
| -------------------------------------------- | --------------------------------------------------------- |
| `pnpm build` / `pnpm start:prod`             | Compile / run the compiled app                            |
| `pnpm db:migrate`                            | Create collections and indexes                            |
| `pnpm db:seed`                               | Update permissions, the Super Admin role and owner roles  |
| `pnpm admin:grant <email>`                   | Make an existing user with a verified email a Super Admin |
| `pnpm openapi:export`                        | Write `docs/api/openapi.json` (no database needed)        |
| `pnpm typecheck`, `pnpm lint`, `pnpm format` | Static checks and formatting                              |
| `pnpm test`                                  | Unit, integration and E2E tests                           |

The `db:*`, `admin:*` and `openapi:*` commands run compiled code, so build first.

## Environment variables

Variables are validated at startup. The app does not start when one is missing or invalid, and the error names the variable without printing its value. Files load in this order, and the real environment always wins: `.env.<NODE_ENV>.local`, `.env.<NODE_ENV>`, `.env`. Set `NODE_ENV` in the shell to choose test or production. Production reads no files.

| Variable                    | Default     | Notes                                                                       |
| --------------------------- | ----------- | --------------------------------------------------------------------------- |
| `NODE_ENV`                  | required    | `development`, `test` or `production`                                       |
| `PORT`                      | `4000`      |                                                                             |
| `API_PREFIX`, `API_VERSION` | `api`, `v1` |                                                                             |
| `MONGODB_URI`               | required    | Must include a database name                                                |
| `JWT_ACCESS_SECRET`         | required    | At least 32 characters                                                      |
| `JWT_ACCESS_EXPIRES_IN`     | `15m`       | `s`, `m`, `h` or `d`                                                        |
| `JWT_REFRESH_SECRET`        | required    | Must differ from the access secret                                          |
| `JWT_REFRESH_EXPIRES_IN`    | `7d`        | Absolute session lifetime; refreshing does not extend it                    |
| `CORS_ORIGINS`              | required    | Comma-separated exact origins; HTTPS only in production                     |
| `LOG_LEVEL`                 | `info`      |                                                                             |
| `TRUST_PROXY_HOPS`          | `0`         | Number of reverse proxies. A wrong value breaks rate limiting by IP address |
| `AUTH_RATE_LIMIT`           | `10`        | Auth requests per minute, per IP address and route                          |

## Architecture

```text
presentation → application → domain ← infrastructure
```

| Folder                                | Responsibility                                                 |
| ------------------------------------- | -------------------------------------------------------------- |
| `src/modules/identity`                | Global users, independent of any tenant                        |
| `src/modules/auth`                    | Login, tokens, sessions, CSRF, global guards                   |
| `src/modules/access-control`          | Roles, permissions, memberships                                |
| `src/modules/tenancy`                 | Tenants, invitations, tenant access, platform administration   |
| `src/modules/audit`                   | Append-only audit log                                          |
| `src/core`                            | Contracts, tenant scope, logging, tokens                       |
| `src/infrastructure`                  | Database connection, migrations, base repository, mail         |
| `src/common`, `src/api`, `src/config` | Shared Nest building blocks; Swagger and health; configuration |

Rules enforced by ESLint:

- `mongoose` is imported only in `infrastructure` folders.
- Domain code imports no framework. Domain and application code import no infrastructure or presentation code.
- Only the files listed in `eslint.config.mjs` may issue a tenant scope or read across tenants.
- `process.env` is read only in `src/config`.

Repository contracts are abstract classes in `domain`, used as injection tokens. Entities carry string ids, so `ObjectId` and Mongoose documents never leave infrastructure.

## Database

### MongoDB Atlas

1. Create a separate project or cluster for each environment.
2. Create a database user for the app with `readWrite` on its own database only. Run migrations with the same or a separate user.
3. Restrict network access to the app's addresses. Never allow `0.0.0.0/0` in production.
4. Put the connection string, with a database name, in `MONGODB_URI`.

Transactions need a replica set. Every Atlas cluster is one. A standalone local `mongod` is not, and operations such as creating a tenant fail on it. Transaction callbacks can be retried, so they must not send email or call other services.

### Collections

| Collection         | Scope                                       | Unique indexes                                  |
| ------------------ | ------------------------------------------- | ----------------------------------------------- |
| `users`            | Global                                      | `email`; `passwordReset.tokenHash` (sparse)     |
| `refresh_sessions` | Global, per user                            | TTL on `expiresAt`                              |
| `tenants`          | Registry                                    | `slug`                                          |
| `permissions`      | Global catalog                              | `key`                                           |
| `roles`            | Tenant, or platform when `tenantId` is null | `tenantId` + `key`                              |
| `memberships`      | Tenant                                      | `tenantId` + `userId`                           |
| `invitations`      | Tenant                                      | `tokenHash`; `tenantId` + `email` while pending |
| `audit_logs`       | Tenant, or platform when `tenantId` is null | none                                            |

`schema_migrations` records applied migrations. Every collection has `createdAt`, and all but `audit_logs` have `updatedAt`. Verification and reset tokens are stored, hashed, on the user.

### Migrations and seeds

`autoIndex` is off. Schema and index changes are migrations in `src/infrastructure/database/migrations`. They are append-only and must be idempotent. Run them as one deployment step. There is no lock, so never run two at once.

## Multi-tenancy

Data is shared in one database and isolated by `tenantId`.

1. **Resolution.** `POST /auth/tenant` stores the selected tenant on the session, after checking membership. No other route accepts a tenant id, whether in the path, query, body or headers.
2. **Verification.** Every request re-reads the session, user, membership, roles and tenant status. Revocation, role changes and suspension apply at once. The cost is several database reads per request.
3. **Switching.** The access token carries the tenant it was issued for, and a token from before a switch gets `401 TENANT_CONTEXT_CHANGED`. Tabs share cookies, however, so a tab showing the previous tenant would send the new token. Clients must therefore send `x-expected-tenant` with the tenant they are showing on every `/tenant` request. A difference gets `409 TENANT_MISMATCH`. The header is only compared, never used to choose a tenant, and requests without it are not checked.
4. **Scope.** Tenant-owned repositories need a `TenantScope`, which only verified code can create. Copies and look-alike objects are rejected at runtime.
5. **Schema guard.** The `tenantOwned` Mongoose plugin rejects queries and aggregations without an exact `tenantId`, joins to other collections, bulk writes and changes to `tenantId`, even when a repository is bypassed.
6. **Platform context.** Platform routes need platform permissions and work on the tenant registry only. A Super Admin has no access to tenant data.

### Adding a tenant-owned collection

Apply `tenantOwned(schema)`, start every unique index with `tenantId`, extend `TenantScopedRepository`, use `@RequireTenantPermission`, add the model to `tenant-isolation.int-spec.ts`, and add a migration.

### Limitations

Isolation is enforced by the application. MongoDB has no row-level security, and the app's database user can read every tenant. The schema guard does not cover the native driver (`model.collection`), change streams, or anyone with database credentials. Two cross-tenant reads exist by design: a user's own memberships, and an invitation found by its secret token.

Consider these Atlas controls as additional layers: least-privilege database users, private endpoints, IP access lists, database auditing, encryption with customer-managed keys, client-side field-level encryption for sensitive fields, and a separate database or cluster for tenants that need stronger isolation.

## Authentication

| Topic             | Design                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------ |
| Passwords         | Argon2id (19 MiB, 2 iterations), 12 to 128 characters                                      |
| Access token      | JWT in an HttpOnly cookie, 15 minutes, checked against the session on every request        |
| Refresh token     | JWT in an HttpOnly cookie limited to the auth path, stored as a SHA-256 hash               |
| Rotation          | Each refresh token works once. Reuse revokes the session and is audited                    |
| Cookies           | `SameSite=Lax`. In production also `Secure`, with `__Host-` or `__Secure-` names           |
| CSRF              | Signed double-submit token plus an `Origin` check on every unsafe request, including login |
| Account discovery | Register, login and forgot-password answer alike for known and unknown emails              |

Client flow: `GET /auth/csrf`, send the token as `x-csrf-token`, log in, then get a new CSRF token, because login replaces it. On `401`, call `POST /auth/refresh` once and retry. Clients must share one refresh call among tabs and parallel requests: a second use of the same token counts as theft and ends the session.

The web app and API must be on the same site in production, for example `app.example.com` and `api.example.com`. `SameSite=Lax` cookies are not sent between unrelated domains.

**Email.** Sent through a replaceable provider adapter; Resend is the first (`EMAIL_PROVIDER=resend`, required in production). In development, by default, messages are written to `.mail/`, which Git ignores; tests send nothing. Setup, DNS and how to switch providers: [spec/EMAIL.md](spec/EMAIL.md).

## Authorization

Routes are closed by default. Each must declare `@Public`, `@Authenticated`, `@RequireTenantPermission` or `@RequirePlatformPermission`, and a test checks this.

Permission keys are defined in code, because code enforces them. Which role holds which permission is data. Each new tenant gets its own copy of Tenant Owner, Tenant Admin, Manager, Staff and Viewer, and can edit every role except Tenant Owner. Super Admin is the only platform role.

- Nobody can grant, edit or remove more access than they hold.
- Only owners manage owners, and the last owner cannot be removed, even by concurrent requests.
- Any user with a verified email can create a tenant.

## API contract

```json
{ "success": true, "data": {}, "meta": { "requestId": "…", "timestamp": "…" } }
{ "success": false, "error": { "code": "VALIDATION_FAILED", "message": "…", "details": [] }, "meta": {} }
```

Lists add `meta.pagination` with `page`, `limit`, `total` and `totalPages`. Query parameters are `page`, `limit` (at most 100), `sortBy`, `sortOrder` and the filters of the route. Unknown fields are rejected. Responses carry `x-request-id`.

| Status | Meaning                                                     |
| ------ | ----------------------------------------------------------- |
| 400    | Validation failed, or an invalid one-time token             |
| 401    | Not signed in, or the session ended                         |
| 403    | No permission, no tenant selected, or the CSRF check failed |
| 404    | Unknown, or in another tenant                               |
| 409    | Conflict                                                    |
| 429    | Rate limited                                                |
| 503    | Database unavailable                                        |

`docs/api/openapi.json` is the source of truth for frontend types. Export it again after every API change.

## Logging

Pino writes JSON with a request id. Request logs contain the method, path, status and duration. Headers, cookies, bodies and query strings are not logged. Known sensitive keys are redacted, and database error messages are dropped, because they can contain values or credentials.

## Testing

| Kind        | Pattern         | Location                                 |
| ----------- | --------------- | ---------------------------------------- |
| Unit        | `*.spec.ts`     | `test/unit` or a module's `tests` folder |
| Integration | `*.int-spec.ts` | `test/integration`                       |
| E2E         | `*.e2e-spec.ts` | `test/e2e`                               |

Integration and E2E tests start a temporary MongoDB replica set. Each file uses its own database and drops it afterwards. Environment values are fixed in `test/config/setup-env.cjs`, so tests cannot reach a real cluster. The first run downloads MongoDB (about 780 MB). Set `MONGOMS_DOWNLOAD_DIR` to choose where it is kept.

Run tests through the pnpm scripts. Jest needs `--experimental-vm-modules` because NestJS 12 ships as ES modules. Node's warning about it is expected.

## Deployment

The full procedure, variables, rollback and go-live checklist are in [spec/PRODUCTION-DEPLOYMENT.md](spec/PRODUCTION-DEPLOYMENT.md), [spec/PRODUCTION-CHECKLIST.md](spec/PRODUCTION-CHECKLIST.md) and [spec/BACKUP-AND-RECOVERY.md](spec/BACKUP-AND-RECOVERY.md). In short:

1. Set the environment variables in the host's secret manager.
2. `pnpm install --frozen-lockfile && pnpm build && pnpm test`
3. `pnpm db:migrate`, then `pnpm db:seed`, once per release.
4. `pnpm start:prod` behind HTTPS, with `TRUST_PROXY_HOPS` set (required in production).
5. Use `/api/v1/health/ready` for readiness and `/live` for liveness.

Before going live:

- Verify the sending domain in Resend and set the email variables ([spec/EMAIL.md](spec/EMAIL.md)).
- Move rate limiting to a shared store if more than one instance runs. Counters are in memory.
- Decide how long to keep audit logs and IP addresses. Nothing deletes them yet.
- Set up Atlas backups, alerts and log shipping.
- Rotating a JWT secret signs everyone out, because there is no key overlap.
