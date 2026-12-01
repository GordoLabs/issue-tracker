---
spec-impact: updates
requirements: [ISSUES-R021, ISSUES-R022]
---

App tier, issue-tracker. The `issues` CLI and its local MCP server move from the TypeScript stand-in in `src/agent/` onto the platform's `core/agent`: a Rust binary in `cli/` that embeds the contract and `user-skills/` at build time, so the three surfaces still cannot drift. The platform pin moves to v0.5.0, which carries `core/agent` in Rust, and a tagged release attaches the binary for Linux, macOS and Windows (`.github/workflows/release.yml`). ISSUES-R021 and ISSUES-R022 now cite platform ADR-0009 instead of this app's ADR-0004, whose agent stand-in is gone; their behavior is unchanged.
