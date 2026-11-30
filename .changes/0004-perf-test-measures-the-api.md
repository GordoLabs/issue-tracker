---
spec-impact: none
---

App tier, issue-tracker. The ISSUES-R019 performance test timed its own contract check inside every request, on the same thread as the API, so it measured the test as much as the API: on the CI runner p95 was 895 ms against a 300 ms budget. It now runs the API in a process of its own, started as production starts it (`node src/server.ts`), checks every reply against the contract after the clock stops, and logs the core count. CI's Postgres runs on a RAM disk, as the local test database does. The budget and the load are unchanged. No requirement changes.
