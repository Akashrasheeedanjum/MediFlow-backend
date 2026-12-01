# MediFlow Backend

NestJS and TypeScript foundation. It contains no business modules, endpoints, database connection or authentication yet.

## Getting started

Requires Node.js 24.9 or later (24.15 or later recommended, because Nest generators expect it) and pnpm.

```bash
pnpm install
pnpm start:dev
```

The server listens on port 4000 unless `PORT` is set in the shell. `.env` files are not loaded yet.

| Command                                            | Purpose                        |
| -------------------------------------------------- | ------------------------------ |
| `pnpm build` / `pnpm start:prod`                   | Compile / run the compiled app |
| `pnpm typecheck` / `pnpm lint`                     | Static checks                  |
| `pnpm format`                                      | Format files                   |
| `pnpm test:unit` / `test:integration` / `test:e2e` | Run one kind of test           |

## Structure

| Folder               | Responsibility                                                         |
| -------------------- | ---------------------------------------------------------------------- |
| `src/modules`        | Business features, one folder each                                     |
| `src/common`         | Reusable Nest building blocks with no business rules                   |
| `src/config`         | Environment loading, config namespaces and validation                  |
| `src/core`           | Contracts and app-wide concerns: events, logging, security, tenancy    |
| `src/infrastructure` | Implementations of core contracts: database, cache, messaging, storage |
| `src/api`            | Swagger setup and API versioning                                       |
| `test`               | Cross-cutting tests and shared test tooling                            |
| `docs`               | Architecture notes, decision records (ADRs), API notes                 |
| `scripts`            | Development and operations scripts                                     |

Empty folders hold a `.gitkeep`. Delete it when you add the first real file.

## Feature modules

Create only the folders a feature needs:

```text
src/modules/<feature>/
├── presentation/     controllers/v1, dto/{request,response}, guards, decorators, pipes, interceptors
├── application/      use-cases, services, interfaces, event-handlers
├── domain/           entities, events, repositories (contracts), constants, exceptions
├── infrastructure/   persistence/{schemas,models,mappers,repositories}
├── tests/            unit tests
└── <feature>.module.ts
```

## Dependency rules

```text
presentation → application → domain ← infrastructure
```

- Domain code imports no framework, ORM or outer layer.
- Application code depends on repository contracts, never on implementations.
- `<feature>.module.ts` binds each contract to its implementation with an injection token.
- Mappers convert between persistence models and domain entities. Persistence models never leave infrastructure.
- A module uses another module only through what that module exports, or through events.
- `process.env` is read only in `src/config`.

ESLint enforces the domain and application import rules and the `process.env` rule. Review enforces the rest.

## Cross-cutting concerns

| Concern            | Location                                                                     |
| ------------------ | ---------------------------------------------------------------------------- |
| Configuration      | `src/config`                                                                 |
| Validation         | `src/common/pipes`, `src/common/validators`; DTOs in each module             |
| Exception handling | `src/common/exceptions`, `src/common/filters`                                |
| Logging            | Contract in `src/core/contracts`, setup in `src/core/logging`                |
| Security           | `src/core/security` (auth strategies in `strategies/`), `src/common/guards`  |
| API versions       | Policy in `src/api/versioning`, controllers in `presentation/controllers/v1` |
| Swagger            | `src/api/docs`                                                               |
| Multi-tenancy      | `src/core/tenancy` for tenant context; repositories apply tenant scoping     |

## Naming

Files are `kebab-case` with a role suffix, and classes are `PascalCase`.

| Kind                      | File                                               |
| ------------------------- | -------------------------------------------------- |
| Controller                | `<name>.controller.ts`                             |
| Use case                  | `<verb>-<noun>.use-case.ts`                        |
| Request / response DTO    | `<name>.request.dto.ts` / `<name>.response.dto.ts` |
| Entity                    | `<name>.entity.ts`                                 |
| Repository contract       | `<name>.repository.ts`                             |
| Repository implementation | `<technology>-<name>.repository.ts`                |
| Event                     | `<name>.event.ts`                                  |

## Testing

| Kind        | Pattern         | Location                                                         |
| ----------- | --------------- | ---------------------------------------------------------------- |
| Unit        | `*.spec.ts`     | `src/modules/<feature>/tests`, or `test/unit` when cross-cutting |
| Integration | `*.int-spec.ts` | `test/integration`                                               |
| E2E         | `*.e2e-spec.ts` | `test/e2e`                                                       |

Jest runs with `--experimental-vm-modules` because NestJS 12 ships as ES modules, so run tests through the pnpm scripts. Node prints an experimental warning; this is expected.

Shared static inputs go in `test/fixtures`, object builders in `test/factories`, test doubles in `test/mocks`, and helpers in `test/utils`. Jest configs are in `test/config`. Test commands pass when there are no tests yet.

## Adding dependencies

Add a library with the first feature that needs it. Record significant choices, such as the database, as an ADR in `docs/decisions`.
