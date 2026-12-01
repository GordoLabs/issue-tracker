# Skills for people using the issue tracker

Agent Skills in the open format, one per persona, for a person's own assistant (Claude, ChatGPT, Codex, Gemini or any agent that reads `SKILL.md` folders). They are not the builder skills in `skills/`, which are for changing this repository.

| Skill                                             | For             | Ask it                                        |
| ------------------------------------------------- | --------------- | --------------------------------------------- |
| [report-issue](report-issue/SKILL.md)             | REPORTER        | "Log this customer problem", "where is #12?"  |
| [triage-backlog](triage-backlog/SKILL.md)         | TRIAGER         | "Triage the new issues"                       |
| [prioritize-backlog](prioritize-backlog/SKILL.md) | PRODUCT-MANAGER | "What should we work on first?"               |
| [work-my-issues](work-my-issues/SKILL.md)         | ASSIGNEE        | "What's next for me?", "I finished #12"       |

Install them where the assistant looks for skills:

```bash
issues skills --install ~/.claude/skills
```

Each skill names the persona it serves in `metadata.persona` and the tools it uses in `metadata.tools`. A test fails if a skill names a tool that does not exist, or a persona has no skill (ISSUES-R025). The tools are the MCP server's (`issues mcp`); every one is also an `issues` command with dashes in place of underscores.
