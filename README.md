# issue-tracker

The issue tracker: the first app built on the [vias](https://github.com/GordoLabs/vias) platform. Start with [AGENTS.md](AGENTS.md).

```bash
pnpm platform   # the pinned platform (checks, skills, Core kits) into .platform/
pnpm install
pnpm db:up      # Postgres for the tests; needs Docker
pnpm test
pnpm check
```

Requires Node 24.2 or later, pnpm 10 and read access to the platform repository.

## From an assistant or a terminal

Everything the screen does is also an MCP tool and an `issues` command, so a person can work from Claude, Codex, Gemini or any assistant that starts a local MCP server. Install the `issues` binary from a release (or build it with `pnpm build:cli`), sign in once with `issues login`, then register `issues mcp` with the assistant. [AGENTS.md](AGENTS.md) has the settings entry, and [user-skills/](user-skills/README.md) has a skill for each kind of user.

## License

Source-available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE.md), the same terms as the platform. You may use, modify and redistribute it for any purpose except offering it as a competing product or service; each version becomes Apache 2.0 two years after it is published. To host it commercially, ask us for a license.
