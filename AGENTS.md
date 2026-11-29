# Issue tracker tenant

**Purpose:** Dogfood tenant: our own issue tracker, the first system built on the stack.

**Status:** one slice, built end to end in TypeScript (ADR-0004). Every requirement in `SPEC.md` is active.

## Run it

```bash
pnpm db:up                 # Postgres on 127.0.0.1:54329, for the tests
pnpm test:issue-tracker    # golden, performance and telemetry tests
pnpm issue-tracker:up      # the whole stack: http://localhost:8080, Grafana on :3000
```

Act as a user by sending their id in `X-User-Id`; `GET /api/users` lists them. The screen has a switcher.

## Layout

| Path                                 | What lives there                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| `contracts/openapi.yaml`             | The HTTP contract. Every response in the golden tests is checked against it        |
| `src/server.ts`, `src/app.ts`        | Entry point; routes, tracing and logging per request                               |
| `src/internal/`                      | Validation, queries, the per-request transaction, telemetry setup                  |
| `web/`                               | The one screen. `view.js` is pure rendering, imported by the golden tests          |
| `tests/golden/`                      | One tagged test per requirement, the end-to-end check, the budget                  |
| `tests/`                             | The harness, the contract validator, and untagged telemetry and robustness tests   |
| `deploy/`                            | `compose.yaml`, the `Dockerfile`, and the database role bootstrap                  |
| `deploy/dev-seed/users.sql`          | The four development users. Applied by Compose and the tests, never by a migration |
| `../../migrations/*_issue_tracker_*` | Schema and row-level security                                                      |

## Rules

- Requirements live in `SPEC.md`; every active one needs a passing test tagged `[ISSUES-Rnnn]`.
- Code other modules must not import goes under an `internal/` directory.
- The database is the last line for every rule it can express. The API connects as `issue_tracker_app`, which owns nothing; give that role a new privilege only in a migration, and only the narrowest one.
- Every query runs through `asUser`, which sets the current user for the transaction. Do not query issues on the bare pool.
- Change the contract and the API together; the tests fail on any response the contract does not declare.
- The performance budget is the `Budget` line of ISSUES-R019. The test reads it from `SPEC.md`.
- See the root `AGENTS.md` for the tier rules and the checks.

- A handler reads and validates the whole request before `asUser` takes a connection. A slow or missing body must never hold a transaction open.
- `deploy/compose.yaml` is a development deploy: its default passwords and the development users must not reach a shared environment.

## Stand-ins

Each stands in for a module that is not built, lives under `internal/` or in this tenant's migrations, and goes when the module arrives (ADR-0004).

| Stand-in                                                                                       | Where                                      | Replaced by                                   |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------- |
| Identity: the unverified `X-User-Id` header                                                    | `src/app.ts`, `src/internal/db.ts`         | `core/auth`                                   |
| The `issue_tracker.users` table and the development users                                      | the schema migration, `deploy/dev-seed/`   | `core/auth`                                   |
| Row-level security conventions: `current_user_id()`, `is_known_user()`, the non-owner app role | the schema migration, `src/internal/db.ts` | `core/data`                                   |
| OpenTelemetry bootstrap, request span, duration metric, JSON log                               | `src/internal/telemetry.ts`, `src/app.ts`  | the TypeScript template                       |
| Request validation and response types written by hand                                          | `src/internal/validation.ts`, `issues.ts`  | types generated from `contracts/openapi.yaml` |
| The screen in plain HTML and ES modules                                                        | `web/`                                     | `core/ui-kit`                                 |

## Decisions

ADR-0004 (the slice in TypeScript: what departs from Core v0 Stack and what stands in for Core).

## Extension points

- A new operation: a route in `src/app.ts`, a query in `src/internal/issues.ts`, a path in the contract.
- A new list on the screen: an entry in `COLUMNS` in `web/view.js` and in `ENDPOINTS` in `web/app.js`.

## Do not touch

- Applied migration files. Add a new one instead.
- The `issues_before_insert` trigger's ownership of `number`, `reporter_id`, `status` and `created_at`: the API must never be able to supply them.
