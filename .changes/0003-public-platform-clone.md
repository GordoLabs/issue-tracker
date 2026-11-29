---
spec-impact: none
---

App tier, issue-tracker. The platform repository becomes public, so `platform.json` names it by its HTTPS URL and the `check` workflow checks it out with the job's own token instead of the `PLATFORM_TOKEN` secret, which was never set. No requirement changes.
