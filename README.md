# issue-tracker

The issue tracker: the first app built on the [fias](https://github.com/GordoLabs/fias) platform. Start with [AGENTS.md](AGENTS.md).

```bash
pnpm platform   # the pinned platform (checks, skills, Core kits) into .platform/
pnpm install
pnpm db:up      # Postgres for the tests; needs Docker
pnpm test
pnpm check
```

Requires Node 24.2 or later, pnpm 10 and read access to the platform repository.
