---
spec-impact: none
---

The issue tracker becomes its own repository (platform ADR-0005). Adds the root files it had from the platform repository: package manifest and lockfile, lint and type settings, CI, the secrets rule, its decision record, and a Dockerfile and Compose file that build from this repository's root. The platform is pinned by tag in platform.json and checked out into .platform/ by pnpm platform, with links so the check CLI and the skills run from here. No requirement changes.
