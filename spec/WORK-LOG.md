# Work Log

Newest first. Add an entry after every task: what, why, files, tests, what is left.

## 2026-12-01: Specification folder

- Split the status file into topics, in both projects.
- No code changed.

## 2026-12-01: Phase 2a (frontend only)

- No backend change. Regression run: unit 25, integration 113, E2E 80, all passed.

## 2026-12-01: Product and design analysis

- Read the requirements and all 18 mockup pages. Seven documents in `docs/`. No code changed.

## 2026-12-01: Stale tab protection

- **Problem:** browser tabs share cookies, so a tab showing company A could write to company B after a switch in another tab. The README had wrongly said that this was impossible.
- **Change:** `x-expected-tenant` is compared with the selected company. Files: `access.guard.ts`, `bootstrap.ts`, README, tests.
- **Tests:** two new tests failed before the change and pass after it.

## 2026-12-01: MongoDB Atlas connected

- Migration and seed applied to the development database. Connection, a read transaction, health and Swagger checked.

## 2026-12-01: Phase 1, foundation

- Configuration, logging, errors, health, API contract.
- Database module, eight collections, migrations, scoped repositories.
- Authentication, sessions, CSRF, email verification, password reset.
- Companies, members, invitations, roles, platform administration, audit.
- **Tests:** unit 25, integration 113, E2E 78. Breaking 20 security controls on purpose made tests fail every time.

## 2026-12-01: Project structure

- Empty NestJS project with layers, tests, lint and formatting.
