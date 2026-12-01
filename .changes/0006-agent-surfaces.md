---
spec-impact: adds
requirements: [ISSUES-R021, ISSUES-R022, ISSUES-R023, ISSUES-R024, ISSUES-R025]
---

App tier, issue-tracker. A person can now work from their own AI assistant instead of the screen. Every operation of the contract is an MCP tool (`issues mcp`, over stdio) and a command of the new `issues` CLI, both built from `contracts/operations.gen.ts`, which `pnpm generate` writes from the contract, so the three surfaces cannot drift. Both call the API as the user who ran `issues login`, with the same `core/auth` session the screen uses, kept in a file only that user can read. `user-skills/` adds one Agent Skill per persona. Every operation in the contract gains a description written for an agent, and the liveness probe is marked `x-agent: false`. The API's behavior is unchanged. This stands in for `core/agent` (ADR-0004). Not built: a remote MCP endpoint with OAuth, so ChatGPT cannot connect, and a packaged binary.
