---
spec-impact: updates
requirements: [ISSUES-R020]
---

App tier, issue-tracker. Moves the platform pin from v0.2.0 to v0.4.0 (the platform is now `vias`, so the kit is `@vias/auth`) and replaces the identity stand-in with core/auth (platform ADR-0006): requests are identified by a sign-in session instead of the unverified X-User-Id header, users live in auth.users, the screen has sign-in and sign-out, and the user list now needs a signed-in user. A change another site starts is refused with 403. The development users are added through core/auth by deploy/dev-seed/users.ts. Deploys must run the Core migration .platform/migrations/20261129204845_auth_schema.sql and set AUTH_DATABASE_URL, AUTH_SECRET and PUBLIC_URL. The API remembers a checked session for 60 seconds (AUTH_SESSION_CACHE_SECONDS, 0 to turn it off), so most requests skip the two queries a session check costs; a session ended outside sign-out stays good until then. No overrides and no ejected components to review.
