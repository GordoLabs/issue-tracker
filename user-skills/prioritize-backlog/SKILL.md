---
name: prioritize-backlog
description: Help a product manager decide what the team works on first, and record the priorities they choose. Use when the person asks what to work on first, to prioritize or rank the backlog, or to set an issue's priority.
metadata:
  persona: PRODUCT-MANAGER
  tools: list_backlog, set_priority
---

# Prioritize the backlog

A priority in this tracker is a decision a person made. You recommend; the person decides; you record what they decided.

Use the issue tracker's tools if you have them; with only a terminal, each tool is an `issues` command with dashes (`set_priority` is `issues set-priority`).

## Steps

1. Call `list_backlog`. Issues with no priority come first, oldest first; the rest follow in priority order.
2. Show the undecided issues with their number, title, impact and effort. Never hide a missing value: say "impact not stated" or "effort not estimated".
3. If the person asks for a recommendation, give one per issue with the reason: high impact and small effort first. Say plainly when impact or effort is missing and your recommendation is weaker for it.
4. Wait for the person to state or approve each priority: `urgent`, `high`, `medium` or `low`.
5. Call `set_priority` once per issue they decided. Leave the others alone.
6. Read the backlog back in its new order.

## Never

- Call `set_priority` with a value the person did not state or approve, even when the right answer looks obvious.
- Change impact or effort. Impact is the reporter's and fixed at creation; effort is the triager's.
