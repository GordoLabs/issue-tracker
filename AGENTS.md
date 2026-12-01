# Issue tracker

**Purpose:** Our own issue tracker, the first app built on the vias platform. This repository is the app; the platform (Core, packs, the check CLI, the skills) is a separate repository pinned by tag.

**Status:** one slice, built end to end in TypeScript on Hono, Drizzle, React and Vitest. Every requirement in `SPEC.md` is active. The slice is reached through the screen, an MCP server and the `issues` CLI, all three built on the one contract.

## Run it

```bash
pnpm platform    # first, and after changing platform.json: the pinned platform into .platform/
pnpm install     # after it: the Core kits are workspace packages inside .platform/
pnpm db:up       # a throwaway Postgres on 127.0.0.1:54329, for the tests
pnpm test        # golden, performance, telemetry and robustness tests (Vitest)
pnpm build       # the screen, into web/dist
pnpm up          # the whole stack: http://localhost:8080, Grafana on :3000
```

`pnpm up` needs `sops`, `age` and an age key whose public half is in `.sops.yaml` (`deploy/compose.sh` says where the key is read from). Sign in on the screen as one of the four development users in `deploy/dev-seed/users.ts` (`rosa@example.com` and the rest). They share one password, `DEV_USER_PASSWORD` in the encrypted secrets: `sops decrypt deploy/secrets.dev.enc.env`. `pnpm up` gives the two database roles their logins on every start, so a data volume from before sign-in works too.

## Use it from an assistant or a terminal

Every operation of the contract is an `issues` command and an MCP tool, generated from the contract, so the three surfaces cannot drift apart (ISSUES-R021).

```bash
pnpm issues login --url http://localhost:8080 --email rosa@example.com   # asks for the password
pnpm issues help                       # every command
pnpm issues create-issue --title "Checkout button unresponsive" --impact high
pnpm issues list-backlog               # JSON on stdout
pnpm issues skills --install ~/.claude/skills   # the four skills in user-skills/
```

To give an assistant the tools, register the MCP server with it. For Claude Desktop, Claude Code, Codex, Gemini CLI and Cursor that is an entry like this in the assistant's MCP settings:

```json
{ "mcpServers": { "issue-tracker": { "command": "node", "args": ["/path/to/issue-tracker/src/agent/cli.ts", "mcp"] } } }
```

The server runs on the person's machine and acts with the session `issues login` saved (`~/.config/issue-tracker/session.json`, or `ISSUES_SESSION_FILE`). It reads the session on every call, so signing in or out needs no restart. Exit codes: 0 done, 1 the API refused, 2 the command was wrong, 3 nobody is signed in, 4 the tracker could not be reached.

## Layout

| Path                                 | What lives there                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| `contracts/openapi.yaml`             | The HTTP contract. Every response in the golden tests is checked against it        |
| `contracts/openapi.gen.ts`           | Types and enum values generated from the contract. Never edited by hand            |
| `src/server.ts`, `src/app.ts`        | Entry point; the Hono app: routes, and tracing and logging per request             |
| `src/internal/`                      | Validation, the Drizzle schema and queries, the per-request transaction, telemetry |
| `contracts/operations.gen.ts`        | The operations agents may use, generated from the contract. Never edited by hand   |
| `src/agent/`                         | The `issues` CLI (`cli.ts`), the MCP server (`mcp.ts`), the session they act with  |
| `user-skills/`                       | One Agent Skill per persona, for a person's own assistant. Not the builder skills  |
| `scripts/generate-operations.ts`     | Writes `contracts/operations.gen.ts`; `pnpm generate` runs it                      |
| `web/`                               | The one screen, a Vite React app. `src/IssueList.tsx` is the tested rendering      |
| `tests/golden/`                      | One tagged test per requirement, the end-to-end check, the budget                  |
| `tests/`                             | The harness, the contract validator, and untagged tests                            |
| `deploy/`                            | `compose.yaml` and its `compose.sh` wrapper, the `Dockerfile`, encrypted secrets   |
| `deploy/compose.test.yaml`           | The tests' Postgres                                                                |
| `deploy/dev-seed/users.ts`           | The four development users. Run by Compose and the tests, never by a migration     |
| `deploy/roles/`                      | Gives the API's two database roles their logins, on every start                    |
| `pnpm-workspace.yaml`                | Names the Core kits this app uses, inside `.platform/`                             |
| `migrations/`                        | Schema and row-level security: plain SQL run by dbmate after Core's, by timestamp  |

## The platform

`platform.json` pins the platform repository at a release tag, and `pnpm platform` checks that tag out into `.platform/`, which is not committed. Three links point into it: `checks/` (the check CLI), `skills/` and `.claude/skills` (the skills). So the commands the skills name work from this repository's root unchanged, and the checks read Core personas and platform decision records from the pinned tag. To take a platform update, change the tag, run `pnpm platform`, then the checks.

## Before asking for review

```bash
pnpm lint
pnpm typecheck
pnpm test     # writes .reports/junit, which `proof` reads
pnpm check    # spec, boundaries, proof, changes, drift
```

Every change adds one file under `.changes/` declaring its spec impact. To run the static checks on every commit: `git config core.hooksPath .githooks`.

## Rules

- Requirements live in `SPEC.md`; every active one needs a passing test tagged `[ISSUES-Rnnn]`.
- Code other modules must not import goes under an `internal/` directory.
- The database is the last line for every rule it can express. The API connects as `issue_tracker_app`, which owns nothing; give that role a new privilege only in a migration, and only the narrowest one.
- Log through `jsonLog` (or the `log` the app was given), never `console` or stdout directly: it writes the stdout line and emits the OpenTelemetry log record that reaches Loki, both with the trace id. Traces, metrics and logs are exported over OTLP only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
- Every query on issues runs through `asUser`, which sets the current user for the transaction.
- A handler reads and validates the whole request before `asUser` takes a connection. A slow or missing body must never hold a transaction open.
- Creating an issue stays one statement: it holds the counter lock until commit (ADR-0004).
- The schema changes in a SQL migration first; `src/internal/schema.ts` follows it. Drizzle Kit is not used.
- Change the contract, run `pnpm generate`, then change the API. A test fails if the generated file is stale, and on any response the contract does not declare.
- A new operation needs a `description` in the contract, written for an agent: when to call it, what comes back, what is refused. `pnpm generate` fails without one. The MCP tool and the `issues` command come from it; never write either by hand. Mark an operation `x-agent: false` only when no person would ask for it.
- `src/agent/` holds no business rule and never touches the database. It calls the API as the signed-in user, so the API and row-level security decide what is allowed. It imports nothing from `src/internal/`.
- The CLI's stdout is its result and the MCP server's stdout is the protocol: neither logs there. `jsonLog` is the API's.
- The password is never an argument, never saved, and never asked of an agent. `issues login` is run by the person.
- A new persona gets a skill in `user-skills/`, and a skill lists the tools it uses in `metadata.tools`.
- Who is making a request comes from the `Authenticator` `createApp` is given (`core/auth`), and from nowhere else: never a header, a query parameter or the body. `src/server.ts` is the only place that chooses which authenticator.
- Sign-in uses its own pool as `issue_tracker_auth`. The API's role, `issue_tracker_app`, never gets a privilege on `auth.accounts` or `auth.sessions`.
- Users are added with `createUser`, as `deploy/dev-seed/users.ts` does. Sign-up stays closed.
- The performance budget is the `Budget` line of ISSUES-R019. The test reads it from `SPEC.md`.
- Secrets go in `deploy/secrets.dev.enc.env` with `sops edit`, never in `compose.yaml` and never in plain text. That file and the development users are for development only.
- The rules every app follows (requirements are proven, the spec changes with the behavior, decisions are recorded) and the formats the checks read are in `.platform/AGENTS.md` and `.platform/checks/AGENTS.md`.

## Stand-ins

Each stands in for a module that is not built and goes when the module arrives (ADR-0004).

| Stand-in                                                                                       | Where                                         | Replaced by             |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------- |
| Row-level security conventions: `current_user_id()`, `is_known_user()`, the non-owner app role | the schema migration, `src/internal/db.ts`    | `core/data`             |
| OpenTelemetry bootstrap, request span, duration metric, log (a stdout line and a log record)   | `src/internal/telemetry.ts`, `src/app.ts`     | the TypeScript template |
| The screen's components and styles                                                             | `web/src/`                                    | `core/ui-kit`           |
| The agent surfaces: the operations generator, the MCP server, the CLI and its session file     | `scripts/generate-operations.ts`, `src/agent/` | `core/agent`            |

## Decisions

ADR-0004: the stack this slice uses, how it uses `core/auth`, how it serves assistants (an MCP server and a CLI generated from the contract), its remaining stand-ins for Core, and the departures that remain. Platform ADR-0006 (`.platform/docs/adr/`): what `core/auth` does and does not do.

## Extension points

None for organizations' forks yet. Inside the app:

- A new operation: a path in the contract with a `description`, regenerate, a route in `src/app.ts`, a query in `src/internal/issues.ts`. Its MCP tool and `issues` command then exist.
- A new job for an assistant: a skill folder in `user-skills/`.
- A new list on the screen: an entry in `COLUMNS` in `web/src/IssueList.tsx` and in `LISTS` in `web/src/api.ts`.

## Do not touch

- `contracts/openapi.gen.ts` and `contracts/operations.gen.ts`: generated.
- Applied migration files. Add a new one instead.
- The `issues_before_insert` trigger's ownership of `number`, `reporter_id`, `status` and `created_at`: the API must never be able to supply them.
