---
spec-impact: none
---

App tier, issue-tracker. `deployer.json` says that a server with 2 GB of memory is enough, so the Deployer offers sizes from there instead of from 4 GB. The image builds within 700 MB, and the API and its Postgres use about 290 MB when idle. No requirement changes. Not tried yet: an install on a real 2 GB server.
