# Production Deployment

How to deploy MediFlow (backend and frontend, phases 1 to 5) to any host. No hosting provider has been chosen yet; nothing here assumes one. The step-by-step go-live list is [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md); backups are in [BACKUP-AND-RECOVERY.md](BACKUP-AND-RECOVERY.md).

Variables are listed by name only. Real values live in the host's secret manager, never in a repository or a ticket.

## 1. Topology

```
Browser ──HTTPS──▶ app.<your-domain>   Next.js frontend (static pages + `next start`, or Vercel)
   │
   └─────HTTPS──▶ api.<your-domain>   NestJS backend (`node dist/main`), one or more instances
                        │
                        └──TLS──▶ MongoDB replica set (for example Atlas), database `mediflow` (or similar)
```

**Both apps must be on the same site**, for example `app.example.com` and `api.example.com`. The session cookies are `SameSite=Lax` and host-only on the API host, so a browser sends them from the web app only when both share a registrable domain. Two default platform domains (for example `*.vercel.app` and `*.onrender.com`, or even two `*.vercel.app` names, which is a public suffix) are cross-site and **login will not work**. Plan custom domains for both.

## 2. Hosting requirements

| Part      | Requirement                                                                                                                                                                                                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend   | Long-running Node.js **24.9 or newer** (`engines` in `package.json`), pnpm 12 (`packageManager`). Not serverless: it keeps a MongoDB pool and runs product imports in the process. One listening port (`PORT`). The host must stop it with `SIGTERM` and allow ~30 s. Health checks over HTTP. |
| Frontend  | Node.js 20.9 or newer for `next build` / `next start`, or a Next.js-native host (Vercel). No server secrets are needed.                                                                                                                                                                        |
| Database  | MongoDB **replica set or sharded cluster** (transactions are used for every stock, purchase and sale posting). A standalone `mongod` will not work. Atlas clusters qualify. TLS on. A backup-capable tier (see BACKUP-AND-RECOVERY).                                                           |
| TLS       | HTTPS on both domains, terminated at the host or a proxy. Production refuses `http://` CORS origins and the frontend refuses an `http://` API URL in a production build (localhost excepted).                                                                                                  |
| Instances | **One backend instance is recommended for now.** Rate limits are counted in memory per instance; with N instances every limit is effectively N times higher. A shared store (Redis) is the upgrade path.                                                                                       |

## 3. Environment variables

### Backend

Validated at start-up (`src/config/validation/env.schema.ts`). A missing or invalid value stops the process with `Invalid environment configuration: NAME (rule), …` and exit code 1. Values are never printed. In production no `.env` file is read: only the real environment.

| Name                     | Required in production | Rule / note                                                                                                                    |
| ------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`               | yes                    | `production`. Turns on secure `__Host-`/`__Secure-` cookies, hides Swagger, disables the file mailer.                          |
| `PORT`                   | no (4000)              | The port the host routes to.                                                                                                   |
| `API_PREFIX`             | no (`api`)             | **Keep the default.** The frontend calls `/api/v1/...`.                                                                        |
| `API_VERSION`            | no (`v1`)              | **Keep the default**, same reason.                                                                                             |
| `MONGODB_URI`            | yes                    | Must include a database name. A name ending in `_dev`, `_development`, `_test` (or `test`) is refused.                         |
| `JWT_ACCESS_SECRET`      | yes                    | 32+ random characters. Also derives the CSRF key.                                                                              |
| `JWT_REFRESH_SECRET`     | yes                    | 32+ random characters, different from the access secret.                                                                       |
| `JWT_ACCESS_EXPIRES_IN`  | no (`15m`)             | A number followed by `s`, `m`, `h` or `d`.                                                                                     |
| `JWT_REFRESH_EXPIRES_IN` | no (`7d`)              | Session lifetime.                                                                                                              |
| `CORS_ORIGINS`           | yes                    | Comma-separated exact `https://` origins, no trailing slash, no wildcard. The first is the web app: email links start with it. |
| `TRUST_PROXY_HOPS`       | **yes**                | Number of proxies in front of the app (load balancer, platform router, CDN). Write `0` if none. See §6.                        |
| `LOG_LEVEL`              | no (`info`)            | Keep `info` or `warn` in production.                                                                                           |
| `AUTH_RATE_LIMIT`        | no (10)                | Auth requests per minute per IP and route. Exports and imports allow max(20, this) per minute.                                 |
| `EMAIL_PROVIDER`         | **yes**                | `resend`. `file` and `disabled` are refused in production. See [EMAIL.md](EMAIL.md).                                           |
| `RESEND_API_KEY`         | with `resend`          | Secret, `re_…`. Backend only.                                                                                                  |
| `EMAIL_FROM`             | with `resend`          | `MediFlow <no-reply@mail.<your-domain>>`, on a domain verified in Resend.                                                      |
| `EMAIL_REPLY_TO`         | no                     | Address for replies.                                                                                                           |

Generate each secret with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Rotating a JWT secret signs everyone out (no key overlap).

### Frontend

| Name                         | Required | Note                                                                                                                                     |
| ---------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL`        | yes      | Origin of the API, e.g. `https://api.example.com`, no path. **Inlined at build time**: set it before `next build`, rebuild to change it. |
| `NEXT_PUBLIC_DESIGN_CATALOG` | no       | Leave **unset** in production (it exposes the internal design catalog page).                                                             |
| `NEXT_TELEMETRY_DISABLED`    | no       | `1` to turn off Next.js telemetry.                                                                                                       |

`NEXT_PUBLIC_*` values are public. The frontend has no secrets.

## 4. Build and start

### Backend

```sh
pnpm install --frozen-lockfile
pnpm build                       # nest build → dist/
pnpm start:prod                  # node dist/main
```

Release-time database commands (run **once per release, from one place**, never from every instance, see §8):

```sh
pnpm db:migrate                  # node dist/cli migrate   – applies pending migrations in order
pnpm db:seed                     # node dist/cli seed      – permissions and platform roles, idempotent
```

### Frontend

```sh
pnpm install --frozen-lockfile
NEXT_PUBLIC_API_URL=https://api.example.com pnpm build
pnpm start -p $PORT              # next start
```

On Vercel: framework "Next.js", build `pnpm build`, set `NEXT_PUBLIC_API_URL` for the Production environment, attach the custom domain. No `vercel.json` is needed.

Never deploy a `.next/` folder built by the Playwright tests: it points at `http://localhost:4100`.

## 5. Database prerequisites

1. A replica set (Atlas: any cluster). The running application needs only `readWrite` on the production database. Migrations also need `dbAdmin` on it (0007 and 0008 set a collection validator with `collMod`). Recommended: an app user with `readWrite`, and a separate migration user with `readWrite` + `dbAdmin`, used only by the release job.
2. Network access: allow only the backend's egress addresses (Atlas IP access list or private endpoint). Do not use `0.0.0.0/0`.
3. Use a separate cluster, or at least a separate database and user, from development and testing. The backend refuses a database named like `*_dev` / `*_test` in production.
4. Pool: each backend instance opens up to 20 connections (`maxPoolSize`). Keep `instances × 20 + 5` below the tier's connection limit.
5. Indexes and collections are created by migrations only (`autoIndex` and `autoCreate` are off). Starting the server never creates, drops or changes anything.

## 6. Domain, HTTPS, proxy and cookies

- Point `app.` and `api.` at the hosts; enable HTTPS (HSTS is sent by both apps).
- `TRUST_PROXY_HOPS` = number of proxies between the browser and Node. Too low: every user shares the proxy's IP, so 10 failed logins per minute lock everyone out, and the audit log records the proxy. Too high: clients can fake their IP with `X-Forwarded-For`. **Check after deploying:** sign in to the web app, then open `https://api.<your-domain>/api/v1/auth/sessions` in the same browser; the current session's `ip` must be your real public IP.
- Production cookie names: `__Host-mf_access`, `__Host-mf_csrf` (path `/`), `__Secure-mf_refresh` (path `/api/v1/auth`). All `HttpOnly; Secure; SameSite=Lax`, host-only on the API host.

## 7. CORS

`CORS_ORIGINS` is the exact list of web-app origins allowed to call the API with credentials, for example `https://app.example.com`. The CSRF guard additionally refuses unsafe requests whose `Origin` is not in that list. Add a staging origin only to the staging backend, never to production.

## 8. Release procedure

1. Take an on-demand backup / snapshot (BACKUP-AND-RECOVERY §3) and note its id.
2. Build the backend release.
3. Run `pnpm db:migrate`, then `pnpm db:seed`, once, from a release job or one shell with the production environment. Migrations are append-only, ordered, recorded in `schema_migrations`, and written to be safe to re-run after a failure.
4. Deploy the backend (rolling or stop-start). Wait for `/api/v1/health/ready` = 200.
5. Build and deploy the frontend with the production `NEXT_PUBLIC_API_URL`.
6. Run the post-deployment checks in [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md) §E.

First release only, after step 3: create the Platform Super Admin with `node dist/cli create-admin <email> "<name>"`. **This sends a password link by email, so email must be configured first** ([EMAIL.md](EMAIL.md), checklist B1).

## 9. Health checks

| Endpoint                   | Use                         | Answers                                                                           |
| -------------------------- | --------------------------- | --------------------------------------------------------------------------------- |
| `GET /api/v1/health/live`  | Liveness (restart if fails) | `200 {"status":"ok"}` while the process serves HTTP. No database access.          |
| `GET /api/v1/health/ready` | Readiness / load balancer   | `200` after a MongoDB `ping` (2 s timeout); `503 DATABASE_UNAVAILABLE` otherwise. |

Neither needs authentication, neither is rate-limited, neither returns versions, hosts or connection details. Successful probes are not written to the request log; a failing readiness check is logged as an error. Suggested probe interval 10–30 s, timeout 5 s, 3 failures.

## 10. Graceful shutdown

On `SIGTERM` the backend stops accepting connections, lets running requests finish and closes the MongoDB pool (`enableShutdownHooks`). Give it a 30 s grace period. A product import running at that moment stops and shows as stopped; confirming it again resumes without repeating rows. Uncaught errors and a failed start are written as one JSON line at level 60 (`fatal`) and exit with code 1, so the host restarts the process.

## 11. Logging and monitoring

- The backend writes JSON lines (pino) to stdout: one per request with `req.id`, method, path (no query string), status and duration, plus application events. Headers, cookies, bodies and query strings are never logged; passwords, tokens, secrets, URIs and emails are redacted; database error messages are dropped.
- Every response has `x-request-id` (a valid incoming one is kept, so a proxy's id flows through). Error bodies include `meta.requestId`; users can quote it, and support finds the log line by it.
- MongoDB connect / disconnect / reconnect / error events are logged under context `Database`.
- **To connect monitoring later** (none is installed): ship stdout to any log service, and alert on `level >= 50`, on `msg: "Unhandled exception"`, on `Database` `disconnected` without `reconnected`, on rising `statusCode: 429`, and on `/health/ready` failures from an external uptime checker. Atlas has its own alerts (connections, replication lag, disk, backup failures); enable them.

## 12. Rollback

| What went wrong                             | Do this                                                                                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend release is broken                  | Redeploy the previous frontend build (Vercel "promote previous deployment", or the previous artifact). Stateless.                                                                                               |
| Backend release is broken, no migration ran | Redeploy the previous backend build. Stateless apart from the database.                                                                                                                                         |
| Backend release ran migrations              | Migrations only add collections, indexes and permissions, so the previous build normally runs on the migrated database: redeploy it first. Do not delete migration records by hand.                             |
| A migration damaged data                    | Stop the backend, restore the backup from release step 1 (BACKUP-AND-RECOVERY §5), redeploy the previous build. Everything written after the backup is lost, so decide with the business owner and announce it. |
| A JWT secret leaked                         | Set a new secret and restart: every session ends, everyone signs in again.                                                                                                                                      |

There are no down-migrations. Keep the last two backend and frontend builds available.

## 13. Known operational limits

- **Email needs manual setup.** Without a verified Resend domain and key, verification, password reset, invitations and `create-admin` links do not arrive (checklist B1, [EMAIL.md](EMAIL.md)). Only acceptance by Resend is logged; delivery is visible in the Resend dashboard.
- No file storage provider: features that need one answer `STORAGE_NOT_CONFIGURED` (none of phases 1–5 depends on it).
- Rate limits are per instance and in memory.
- Product imports run inside the API process, without a job queue.
- Audit logs and session IPs are kept forever until a retention rule is decided.
