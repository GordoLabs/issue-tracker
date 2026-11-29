# ADR-0004: The issue tracker slice in TypeScript

**Status:** accepted (2026-11-29)

## Context

The issue tracker is the first system built on the stack, and the first slice has to exist end to end in one language before any of it is generalized: migration, row-level security, contract, API, a screen, golden tests, a performance budget, telemetry and a deploy. Core v0 Stack prescribes the tools (Hono, Drizzle, types generated from the contract, React with the UI kit, Vitest, SOPS), but the Core modules the slice would stand on (`auth`, `data`, `ui-kit`) and the TypeScript template are still placeholders. The tenant spec also rules out roles, permissions and any grouping of issues.

## Decision

- **TypeScript is the one language**, on the prescribed stack: Hono for the API, Drizzle for queries, `openapi-typescript` for types generated from `contracts/openapi.yaml`, React (built with Vite) for the screen, Vitest for the tests, SOPS with age for deploy secrets.
- **The tenant stands in for what Core will own.** Each stand-in lives under `src/internal/`, in `web/` or in the tenant's migration, and is listed in the tenant's `AGENTS.md` with the module that replaces it. Nothing was added to `core/`.
  - *Identity is the `X-User-Id` header.* The spec leaves identity to the implementation and puts sign-in out of scope. The header names a user and is not verified; it stands in for `core/auth` and is not a security boundary against a hostile caller.
  - *Row-level security enforces "a known current user", not tenancy or ownership.* The spec says every user sees and may change every issue, so there is no row to hide from one user and show another, and an owner or organization column would model a grouping the spec excludes. The API connects as `issue_tracker_app`, a role that owns nothing, and sets `app.current_user_id` per transaction. Policies make issues invisible and unwritable without a known user and pin the reporter of a new issue to the current user. Column grants make title, description, impact, reporter and creation time immutable and deletion impossible. This stands in for the conventions of `core/data`.
  - *The screen's components are local.* They stand in for `core/ui-kit`.
  - *Telemetry is OpenTelemetry, set up by hand* in one Hono middleware: a server span per request, a span per transaction, a request-duration histogram, JSON logs carrying the trace id. This stands in for the template's bootstrap.
- **Departures that remain, each deliberate:**
  - *Migrations are plain SQL run by dbmate, not Drizzle Kit.* The repository shares one migration stream across languages. `src/internal/schema.ts` describes the tables to Drizzle and must be changed with the migration.
  - *The API has no build step.* Node runs its `.ts` sources directly, as the check CLI does, so the code stays within erasable syntax. Only the screen is built.
  - *Request validation is written by hand.* The generated file supplies the types and the allowed enum values; the messages the spec requires ("naming the title field", "listing the allowed values") are ours. The tests validate every response against the contract.
  - *`openapi-typescript` runs on TypeScript 5* through a scoped override in `pnpm-workspace.yaml`, because it needs a compiler API that TypeScript 7 does not ship.
- **Issue numbers come from a counter row, not a sequence**, because the spec wants numbers sequential with none consumed by a rejected request. Creating an issue is therefore a single statement inside its transaction: the counter stays locked until commit, and a second round trip there doubled the p95 of the whole API under load.
- **Users are a development fixture, not a migration.** `deploy/dev-seed/users.sql` is applied by Compose and the test harness. With header identity a known user id is a credential, so fixed ids must not ship in the shared migration stream.
- **Tests need a real Postgres**, because row-level security cannot be proven against a fake. `pnpm db:up` starts a passwordless, loopback-only, in-memory one that holds nothing but the tests' throwaway databases.
- **Deploy secrets are encrypted in the repository.** `deploy/secrets.dev.enc.env` is encrypted to the age recipients in `.sops.yaml`; Compose has no default for any password.

## Alternatives

- **The fewest moving parts** (`node:http`, SQL through `pg`, hand-written types, plain HTML and ES modules, default passwords). The slice was first built this way and reworked: it had to be replaced before a second slice could copy it.
- **Build `core/auth`, `core/data`, `core/ui-kit` and the template first.** That generalizes from zero consumers; the slice exists to show what they need.
- **Drizzle Kit migrations.** One tool fewer for TypeScript, and a second migration stream for every other language.
- **A sequence for issue numbers.** Concurrent, but it gaps on rollback.
- **Seeding users in a migration.** Simplest for a demo, and it hands every deployment four working identities.

## Consequences

- `pnpm test` needs Docker or a Postgres; `node checks/src/cli.ts spec boundaries` still needs nothing. Running the stack needs `sops`, `age` and a key listed in `.sops.yaml`.
- When `core/auth` and `core/data` are built, the header and the tenant's own policies are the first things to replace, and ISSUES-R020 is the requirement that must keep passing.
- The TypeScript service template should be extracted from this tenant rather than written fresh.
- Revisit the hand-written validation if a second tenant repeats it, and the TypeScript 5 override when `openapi-typescript` supports TypeScript 7.
