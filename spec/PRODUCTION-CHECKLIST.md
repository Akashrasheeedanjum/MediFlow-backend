# Production Checklist

Work through it top to bottom for the first production (or staging) deployment, and section E after every release. How each step is done: [PRODUCTION-DEPLOYMENT.md](PRODUCTION-DEPLOYMENT.md). Backups: [BACKUP-AND-RECOVERY.md](BACKUP-AND-RECOVERY.md).

State on 2026-12-03 (phase 8 review): code-side items are done; everything marked **manual** needs an account, a secret or a decision that only the owner can provide.

## A. Blockers (must be solved before real users)

| #   | Item                                                                                                                                                                                                                                                                                                          | State               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| B1  | **Email provider.** Resend is implemented ([EMAIL.md](EMAIL.md)). Left: verify the sending domain in Resend (DNS), create a sending-only API key, set the email variables, and send one real test of each email. Until then `create-admin`, invitations, verification and password reset cannot reach anyone. | Open (manual setup) |
| B2  | **Custom domains** for web app and API on the same registrable domain (cookies are `SameSite=Lax`).                                                                                                                                                                                                           | Manual              |
| B3  | **Production MongoDB** replica set with backups enabled, separate from development.                                                                                                                                                                                                                           | Manual              |
| B4  | **Hosting** chosen for a long-running Node 24 backend and for the Next.js frontend.                                                                                                                                                                                                                           | Manual              |

## B. Accounts, secrets and configuration

- [ ] Production cluster created; app user (`readWrite`) and migration user (`readWrite` + `dbAdmin`) created; network access limited to the backend.
- [ ] Database name does not end in `_dev` / `_test` (the backend refuses it).
- [ ] `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` generated (48 random bytes each, different), stored only in the host's secret manager.
- [ ] Backend variables set: `NODE_ENV=production`, `MONGODB_URI`, both JWT secrets, `CORS_ORIGINS` (https web origin), `TRUST_PROXY_HOPS` (counted for the chosen host), optionally `PORT`, `LOG_LEVEL=info`.
- [ ] `API_PREFIX` / `API_VERSION` left at their defaults (`api`, `v1`).
- [ ] Frontend variable set for **build time**: `NEXT_PUBLIC_API_URL=https://api.<domain>`. `NEXT_PUBLIC_DESIGN_CATALOG` not set.
- [ ] No `.env` file shipped with the backend build (production ignores them anyway) and none committed (`.gitignore` covers `.env*` except `.env.example`).
- [ ] Email configured: `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` (sending access only), `EMAIL_FROM` on a domain shown as Verified in Resend, optionally `EMAIL_REPLY_TO`. First `CORS_ORIGINS` entry is the web app (email links start with it).

## C. Infrastructure

- [ ] HTTPS on both domains; HTTP redirects to HTTPS.
- [ ] Backend health checks: liveness `GET /api/v1/health/live`, readiness `GET /api/v1/health/ready`.
- [ ] Shutdown grace period ≥ 30 s (`SIGTERM`).
- [ ] One backend instance (in-memory rate limits) unless a shared rate-limit store is added.
- [ ] Pool budget: instances × 20 connections below the cluster limit.
- [ ] Logs from stdout retained somewhere searchable (host log view at minimum).
- [ ] Atlas (or equivalent) alerts on: connections, replication lag, disk, backup failure.
- [ ] External uptime check on `/api/v1/health/ready`.
- [ ] Backups scheduled and one **test restore** done (BACKUP-AND-RECOVERY §6).

## D. First release

1. [ ] On-demand backup (empty database is fine; proves the mechanism).
2. [ ] `pnpm db:migrate` with the migration user → applies 0001 to 0011.
3. [ ] `pnpm db:seed` → permissions and platform roles.
4. [ ] Deploy backend; `/health/ready` returns 200.
5. [ ] Deploy frontend built with the production API URL.
6. [ ] `node dist/cli create-admin <email> "<name>"` (needs B1); set the password from the email link.
7. [ ] Platform settings reviewed (self-registration off unless wanted; approval required).

## E. Post-deployment verification (every release)

Do these against the real domains, in a normal browser window.

- [ ] `GET https://api.<domain>/api/v1/health/live` → 200; `/health/ready` → 200.
- [ ] `GET https://api.<domain>/api/docs` → 404 (Swagger is off in production).
- [ ] Response headers of the API include `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `x-request-id`.
- [ ] Response headers of the web app include `Content-Security-Policy: frame-ancestors 'none'…`, `X-Frame-Options: DENY`, `Strict-Transport-Security`.
- [ ] Sign in works; the cookies are `__Host-mf_access`, `__Secure-mf_refresh`, `__Host-mf_csrf`, all `Secure`, `HttpOnly`.
- [ ] `https://api.<domain>/api/v1/auth/sessions` shows your real public IP (else fix `TRUST_PROXY_HOPS`).
- [ ] A wrong password answers "The email or password is incorrect"; the 11th attempt within a minute answers 429.
- [ ] Sign out, then press Back: the app returns to the login page and API calls answer 401.
- [ ] As a pharmacy user: open products, stock, a purchase order list, the POS (search a product), the sales list.
- [ ] As the Platform Admin: the pharmacies list opens; pharmacy data (products, stock, sales) is **not** reachable.
- [ ] Browser console on the web app: no requests to `localhost` and no mixed-content warnings.
- [ ] Logs: request lines are JSON, show no cookies, tokens or query strings; health probes are not logged.

## F. Before inviting real pharmacies

- [ ] B1 solved, and invitation, verification and password reset emails tested end to end.
- [ ] Retention for audit logs and session IP addresses decided (currently kept forever).
- [ ] A restore drill completed and timed (BACKUP-AND-RECOVERY §6).
- [ ] An owner for alerts and a way for users to report problems (quote the `requestId` shown in errors).

## Done in code (phase 8)

| Area                   | State                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Env validation         | Done. Missing/invalid variables stop the start; production requires `TRUST_PROXY_HOPS`, https CORS, a non-dev/test database. |
| Security headers       | Done. API: helmet + `Cache-Control: no-store`. Web app: CSP `frame-ancestors`, `X-Frame-Options`, nosniff, HSTS, referrer.   |
| Rate limits            | Done. Auth routes 10/min, exports and imports 20/min, everything else 300/min (per IP and route).                            |
| Fatal errors           | Done. Failed start, uncaught exceptions and unhandled rejections → one sanitized `fatal` JSON line, exit 1.                  |
| Health checks          | Done (existing). Probe requests no longer flood the log.                                                                     |
| API URL in the web app | Done. A production build refuses a non-local `http://` API URL.                                                              |
