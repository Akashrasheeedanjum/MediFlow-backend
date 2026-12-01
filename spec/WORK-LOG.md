# Work Log

Newest first. Add an entry after every task: what, why, files, tests, what is left.

## 2026-12-02: Phase 2b finished

- Employees can be filtered by one permitted location, for the branch selector.
- Migration 0002, seed and the first Platform Admin on the development database. A backup was taken outside of the repository.
- **Tests:** unit 35, integration 169, E2E 131. Four deliberate faults in the new filter were detected, one only after a test was sharpened.
- All development and fault tests ran on copies, because the developer's servers were running.

## 2026-12-02: Phase 2b, backend

- Architecture written first: [PHASE-2B.md](PHASE-2B.md).
- Platform settings, creating a pharmacy with an invited admin, approval. Platform and company accounts are separated in six places.
- Ten roles, roles per branch, locations, employees, mail links, file storage contract, migration 0002, `admin:create`.
- **Tests:** unit 35, integration 168, E2E 130. 31 deliberate faults in security controls were all detected. Upgrade from the previous version tested with real processes.
- **Found while testing:** the E2E setup of the frontend called the CLI synchronously, which stopped the test database. This also explains a slow seed seen earlier.
- **Incident:** the developer's backend ran in watch mode while security controls were broken on purpose for tests, so it reloaded that code. The database was checked afterwards: nothing had changed. Such tests now run on a copy.
- **Left:** company screens, applying migration 0002 to Atlas.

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
