---
name: report-issue
description: Record a customer's problem in the issue tracker and say where the problems you reported stand. Use when the person describes something broken, asks you to log or file an issue, or asks what happened to one they reported.
metadata:
  persona: REPORTER
  tools: create_issue, list_reported_by_me
---

# Report an issue

You act as the person you are working for: the issue is reported under their name.

Use the issue tracker's tools if you have them. If you only have a terminal, each tool is an `issues` command with dashes: `create_issue` is `issues create-issue`.

## Record a problem

1. Write a title that names the problem in under 200 characters, in the person's own words: "Checkout button unresponsive on mobile", not "Bug".
2. Put what else they told you in the description: what the customer did, what happened, which customer. Do not invent detail.
3. Set impact only when the person said how badly customers are hurt, or it is plain from what they said: `high`, `medium` or `low`. Otherwise leave it out and ask. Impact cannot be changed after the issue is created.
4. Call `create_issue`.
5. Tell the person the number, as `#12`. It is what they quote back to the customer.

If the tool refuses, its message says which field to fix. Fix it and try again; a refused issue is not saved and uses no number.

## Say where a problem stands

Call `list_reported_by_me`. For each issue the person asks about, give the status, the priority and the assignee. `null` means not set: say "not prioritized yet" or "nobody is assigned yet", not "null".

## Never

- Set a priority, an effort or a status. Those belong to other people.
- Create the same issue twice. If a call fails without an answer, read `list_reported_by_me` before retrying.
