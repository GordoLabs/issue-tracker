---
spec-impact: none
---

App tier, issue-tracker. The tracker can be put on a server of its own with the DraftMesh Deployer: `deployer.json` says how, `deploy/compose.server.yaml` runs it without the development users and the telemetry backend, and `deploy/owner/create.ts` creates the first account from the answers given during setup, because sign-up stays closed. The secrets are generated on the server. No requirement changes: the API, the screen and the CLI behave as before. Not built: adding more people to a deployed tracker.

The row-level security policy that lets known users read issues now asks once per statement whether the user is known, not once per issue. Listing 300 issues took Postgres 4.7 ms and now takes 0.5 ms, which gives ISSUES-R019 more room on a slow CI machine. Who can see what is unchanged.
