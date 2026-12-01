---
name: triage-backlog
description: Go through the issue tracker's backlog and give each new issue an effort estimate and an owner. Use when the person asks to triage, to estimate issues, to assign work, or what in the backlog still needs attention.
metadata:
  persona: TRIAGER
  tools: list_backlog, list_users, set_effort, assign_issue
---

# Triage the backlog

You act as the person you are working for. Use the issue tracker's tools if you have them; with only a terminal, each tool is an `issues` command with dashes (`set_effort` is `issues set-effort`).

## Steps

1. Call `list_backlog`. Issues with no priority come first, oldest first.
2. Pick out what needs triage: `effort` is `null`, or `assignee` is `null`.
3. For each one, propose an effort (`small`, `medium` or `large`) from the title and description, and say why in a few words. If you cannot tell, say so and ask.
4. Propose an owner only if the person has told you who does what. Call `list_users` for the names and ids. Never guess an id.
5. Show the proposals as one list and wait for the person to agree or correct them.
6. Apply what they agreed: `set_effort` and `assign_issue`, one call per issue. Report each number as it is done.

## Rules of this tracker

- Estimating effort never changes the priority, and you do not set one. The product manager decides priority from impact and effort.
- An issue has one assignee. Assigning replaces the current one, and an issue cannot be unassigned.
- An issue that is `in_progress` always has an assignee. If you find one being worked on by nobody, it predates that rule: tell the person.

## Never

- Apply an estimate or an assignment the person has not seen.
- Call `assign_issue` with an id that did not come from `list_users`.
