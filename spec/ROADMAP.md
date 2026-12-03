# Roadmap

| Phase | Content                                                                       | State                                                |
| ----- | ----------------------------------------------------------------------------- | ---------------------------------------------------- |
| 1     | Foundation, authentication, tenancy                                           | ✅                                                   |
| 2a    | Frontend only: design system, shell, sign-in, company selection               | ✅                                                   |
| 2b    | Platform administration, roles, locations, branch access, employees, adapters | ✅                                                   |
| 2c    | Settings core: currency, time zone, tax, document numbers                     | ✅                                                   |
| 2d    | Storage and API for custom fields                                             | ✅                                                   |
| 3a    | Units, categories, brands, catalog permissions, currency lock, expiry windows | ✅                                                   |
| 3b    | Products: SKU, barcodes, packaging, prices, costs, versions                   | ✅                                                   |
| 3c    | Stock ledger, batches, opening stock, location guard                          | ✅                                                   |
| 3d–3g | Stock views, adjustments, transfers, reports                                  | ✅                                                   |
| 4     | Suppliers and purchasing                                                      | 🟡 built, migration 0010 not applied; payments later |
| 5     | POS and sales                                                                 | 🟡 built, migration 0011 not applied                 |
| 6     | Online store and marketing                                                    | ⬜                                                   |
| 7     | Dashboard, reports, form builder                                              | ⬜                                                   |
| 8     | Hardening and release                                                         | ⬜                                                   |

## Steps of phase 2b

| Step | Content                                                                   | Backend | Frontend         |
| ---- | ------------------------------------------------------------------------- | ------- | ---------------- |
| 0    | Architecture documents                                                    | ✅      | ✅               |
| 1    | Platform boundary, creating a pharmacy, invitation of its admin, settings | ✅      | ✅               |
| 2    | Password reset and invitation pages                                       | ✅      | ✅               |
| 3    | Ten roles and the migration of existing data                              | ✅      | no screen needed |
| 4    | Locations                                                                 | ✅      | ✅               |
| 5    | Roles per branch, branch access                                           | ✅      | ✅               |
| 6    | Employees                                                                 | ✅      | ✅               |
| 7    | Mail and file storage contracts                                           | ✅      | no screen needed |
| 8    | Screens for members, invitations, roles; branch selector                  | ✅      | ✅               |

Steps of phase 3 are in [PHASE-3.md](PHASE-3.md). Phase 5 is described in [PHASE-5.md](PHASE-5.md); before calling it done: apply 0011 to the development database and run the E2E and `api-contract` suites. Phase 4 is described in [PHASE-4.md](PHASE-4.md); before calling it done: apply 0010 and the seed to the development database, run the E2E and `api-contract` suites, and decide where supplier payments live. Phase 3c must follow its mandatory rules R1 to R5.

## How to continue

1. Read `spec/README.md`, then the main README, then the analysis in `docs/` next to the repositories.
2. Answer the open questions of the next phase.
3. Build one module at a time, in the order given in the README: domain, persistence, use cases, endpoints, tests.
   A module whose records carry custom fields adds `customFields: customFieldsPath` to its schema, calls `CustomFieldValuesService.prepare` in its create and update transactions, and turns its entity on in `AVAILABLE_ENTITIES` (see PHASE-2D).
4. Every tenant-owned collection needs isolation tests.
5. Run `pnpm lint && pnpm typecheck && pnpm test && pnpm build`.
6. Run `pnpm openapi:export`, then `pnpm api:generate` in the frontend.
7. Update the files in `spec/`.
