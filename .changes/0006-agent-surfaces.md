---
spec-impact: adds
requirements: [ISSUES-R021, ISSUES-R022, ISSUES-R023, ISSUES-R024, ISSUES-R025]
---

App tier, issue-tracker. A person can now work from their own AI assistant instead of the screen. Every operation of the contract is an MCP tool (`issues mcp`, over stdio) and a command of the new `issues` CLI, a Rust binary in `cli/` built on the platform's `core/agent`, which embeds the contract at build time, so the three surfaces cannot drift. The platform pin moves to the tag that carries `core/agent` in Rust, and a tagged release attaches the binary for Linux, macOS and Windows (`.github/workflows/release.yml`). Both call the API as the user who ran `issues login`, with the same `core/auth` session the screen uses, kept in a file only that user can read. `user-skills/` adds one Agent Skill per persona. Every operation in the contract gains a description written for an agent, and the liveness probe is marked `x-agent: false`. The API's behavior is unchanged. Not built: a remote MCP endpoint with OAuth, so ChatGPT cannot connect.
