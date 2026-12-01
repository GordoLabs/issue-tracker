# ADR-0004: The issue tracker slice in TypeScript

**Status:** accepted (2026-11-29)

## Context

The issue tracker is the first system built on the stack, and the first slice has to exist end to end in one language before any of it is generalized: migration, row-level security, contract, API, a screen, golden tests, a performance budget, telemetry and a deploy. Core v0 Stack prescribes the tools (Hono, Drizzle, types generated from the contract, React with the UI kit, Vitest, SOPS), but the Core modules the slice would stand on (`auth`, `data`, `ui-kit`) and the TypeScript template are still placeholders. The tenant spec also rules out roles, permissions and any grouping of issues.

## Decision

- **TypeScript is the one language**, on the prescribed stack: Hono for the API, Drizzle for queries, `openapi-typescript` for types generated from `contracts/openapi.yaml`, React (built with Vite) for the screen, Vitest for the tests, SOPS with age for deploy secrets.
- **The tenant stands in for what Core will own.** Each stand-in lives under `src/internal/`, in `web/` or in the tenant's migration, and is listed in the tenant's `AGENTS.md` with the module that replaces it. Nothing was added to `core/`.
  - *Identity is no longer a stand-in.* The slice first named its user in an unverified `X-User-Id` header. Since platform v0.3.0 it uses `core/auth` (platform ADR-0006): `createApp` is handed an `Authenticator` and asks it who is making each request, the built-in authenticator serves sign-in under `/api/auth`, and users are rows in `auth.users`. The app's own `users` table is gone; the users it held kept their ids, with no way to sign in. The session is a cookie, so the API also refuses a change whose `Origin` is another site.
  - *Row-level security enforces "a known current user", not tenancy or ownership.* The spec says every user sees and may change every issue, so there is no row to hide from one user and show another, and an owner or organization column would model a grouping the spec excludes. The API connects as `issue_tracker_app`, a role that owns nothing, and sets `app.current_user_id` per transaction. Policies make issues invisible and unwritable without a known user and pin the reporter of a new issue to the current user. Column grants make title, description, impact, reporter and creation time immutable and deletion impossible. This stands in for the conventions of `core/data`.
  - *The screen's components are local.* They stand in for `core/ui-kit`.
  - *Telemetry is OpenTelemetry, set up by hand* in one Hono middleware: a server span per request, a span per transaction, a request-duration histogram, JSON logs carrying the trace id. This stands in for the template's bootstrap.
  - *Assistants are served by code generated from the contract.* A person may work from their own AI assistant instead of the screen, so every operation of the contract is also an MCP tool and a command of the `issues` CLI. `scripts/generate-operations.ts` writes the list of operations with their arguments as JSON Schema; the MCP server and the CLI are both built from that list and hold no operation of their own, so the three surfaces cannot disagree. Both call the HTTP API as the signed-in user and never the database, so every rule stays where it already is. The session is the one `core/auth` gives the screen, obtained by `issues login` and kept in a file only the user can read. The MCP server runs on the person's machine over stdio. Each persona has an Agent Skill in `user-skills/`. This stands in for `core/agent`, which is specified in the platform and not built.
- **Departures that remain, each deliberate:**
  - *Migrations are plain SQL run by dbmate, not Drizzle Kit.* The repository shares one migration stream across languages. `src/internal/schema.ts` describes the tables to Drizzle and must be changed with the migration.
  - *The API has no build step.* Node runs its `.ts` sources directly, as the check CLI does, so the code stays within erasable syntax. Only the screen is built.
  - *Request validation is written by hand.* The generated file supplies the types and the allowed enum values; the messages the spec requires ("naming the title field", "listing the allowed values") are ours. The tests validate every response against the contract.
  - *`openapi-typescript` runs on TypeScript 5* through a scoped override in `pnpm-workspace.yaml`, because it needs a compiler API that TypeScript 7 does not ship.
- **Issue numbers come from a counter row, not a sequence**, because the spec wants numbers sequential with none consumed by a rejected request. Creating an issue is therefore a single statement inside its transaction: the counter stays locked until commit, and a second round trip there doubled the p95 of the whole API under load.
- **Users are a development fixture, not a migration.** `deploy/dev-seed/users.ts` adds four users through `core/auth`, and is run by Compose and the test harness. They are working sign-ins, so they must not ship in the migration stream. Sign-up stays closed: a real deployment adds its users the same way, with its own script.
- **The Core kit is a workspace package in the platform checkout**, `.platform/core/auth`, named in `pnpm-workspace.yaml`, not a git dependency. Node runs TypeScript sources directly but refuses to inside `node_modules`; a workspace link resolves to the checkout, where it will. The cost is that `pnpm platform` must run before `pnpm install`, and the image build needs the checkout.
- **Sign-in has its own database role and connections.** `issue_tracker_auth` may read and write the `auth` schema; `issue_tracker_app`, which runs every other query, can read a user's id, name and email and nothing that would let it sign in as one.
- **Tests need a real Postgres**, because row-level security cannot be proven against a fake. `pnpm db:up` starts a passwordless, loopback-only, in-memory one that holds nothing but the tests' throwaway databases.
- **Deploy secrets are encrypted in the repository.** `deploy/secrets.dev.enc.env` is encrypted to the age recipients in `.sops.yaml`; Compose has no default for any password.

## Alternatives

- **Hand-written MCP tools and commands.** Free to name and shape each one well, and free to drift from the API: a new operation would reach the screen and not the assistant.
- **An MCP endpoint inside the API, over HTTP.** It is what an assistant on the internet needs, and it needs OAuth, which `core/auth` does not have. A local server with the person's own session works today with every assistant that starts local servers.
- **Tools that query the database directly.** Fewer hops, and a second path past the API's validation that every rule would have to be kept true on.

- **The fewest moving parts** (`node:http`, SQL through `pg`, hand-written types, plain HTML and ES modules, default passwords). The slice was first built this way and reworked: it had to be replaced before a second slice could copy it.
- **Build `core/auth`, `core/data`, `core/ui-kit` and the template first.** That generalizes from zero consumers; the slice exists to show what they need.
- **Drizzle Kit migrations.** One tool fewer for TypeScript, and a second migration stream for every other language.
- **A sequence for issue numbers.** Concurrent, but it gaps on rollback.
- **Seeding users in a migration.** Simplest for a demo, and it hands every deployment four working identities.

## Consequences

- `pnpm test` needs Docker or a Postgres; `node checks/src/cli.ts spec boundaries` still needs nothing. Running the stack needs `sops`, `age` and a key listed in `.sops.yaml`.
- When `core/data` is built, the app's own policies are the next thing to replace, and ISSUES-R020 is the requirement that must keep passing.
- Every request now costs a session lookup: p95 under the budget's load went from about 177 ms to about 205 ms, against a budget of 300 ms.
- The built-in authenticator has no password reset, so a forgotten password is fixed by an operator. Use a provider's authenticator before this app has users who cannot ask one (platform ADR-0006).
- An assistant that cannot start a local program, such as ChatGPT, cannot use the tracker until `core/auth` can issue tokens to a remote MCP client. The assistant's use of a tool is not recorded as distinct from the person's own: the API sees one session.
- Using the tools needs a checkout of this repository and Node on the person's machine. There is no packaged `issues` binary.
- A tool's name and arguments are the operation's, so renaming an operation renames what assistants and skills call. Treat `operationId` as public.
- The TypeScript service template should be extracted from this tenant rather than written fresh.
- Revisit the hand-written validation if a second tenant repeats it, and the TypeScript 5 override when `openapi-typescript` supports TypeScript 7.
