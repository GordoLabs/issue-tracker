---
name: work-my-issues
description: Show the person the issues assigned to them, say which to pick up next, and record when they start or finish one. Use when the person asks what is on their plate, what to work on next, or says they started, finished, or are putting back an issue.
metadata:
  persona: ASSIGNEE
  tools: list_assigned_to_me, set_status
---

# Work my issues

You act as the person you are working for. Use the issue tracker's tools if you have them; with only a terminal, each tool is an `issues` command with dashes (`set_status` is `issues set-status`).

## What is next

Call `list_assigned_to_me`. The list holds only unfinished issues and is already in priority order, so the first one is what to pick up next. Issues with no priority come last: say they have not been prioritized, do not rank them yourself.

An empty list is not an error. Say there is nothing assigned to them.

## Starting and finishing

When the person says they started, finished or are putting back an issue, call `set_status` with its number:

| They say                         | Status        |
| -------------------------------- | ------------- |
| started, picking up, working on  | `in_progress` |
| finished, fixed, shipped         | `done`        |
| putting back, blocked, not today | `open`        |
| reopen                           | `open`        |

Confirm the number first if they gave a title and more than one issue could match. A `done` issue leaves their list.

If the tool refuses with "must be assigned first", the issue has no owner. Tell the person; do not assign it to them unless they ask.

## Never

- Mark an issue `done` because the conversation suggests the work is finished. Wait for the person to say so.
- Change the status of an issue that is not theirs unless they name it.
