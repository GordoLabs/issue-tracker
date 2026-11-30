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

## License

Source-available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE.md), the same terms as the platform. You may use, modify and redistribute it for any purpose except offering it as a competing product or service; each version becomes Apache 2.0 two years after it is published. To host it commercially, ask us for a license.
