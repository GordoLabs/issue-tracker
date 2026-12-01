---

module: issue-tracker
prefix: ISSUES
---

# Issue tracker spec

A thin slice: create an issue, feed and set its priority, assign it, move it through statuses, and list it. Personas are in `personas/`. Every requirement is `active`: each has a passing test tagged with its ID under `tests/golden/`. The HTTP contract is `contracts/openapi.yaml`.

The slice is reached three ways, and all three go through the same contract: the screen, an MCP server for a person's own AI assistant, and the `issues` command for terminals and coding agents (see "Working through an agent").

## Scope

Seven capabilities, end to end:

1. Create an issue, with customer impact
2. Estimate effort
3. Set priority
4. Assign an issue to a user
5. Change status
6. List my issues (assigned to me, or reported by me)
7. List the backlog

## Status and priority by persona

Status and priority are the two features every persona depends on. Each has one owner; the others feed it or read it.

| Persona         | Status                                 | Priority                                      |
| --------------- | -------------------------------------- | --------------------------------------------- |
| REPORTER        | Reads it on issues they reported       | Feeds it: records customer impact at creation |
| TRIAGER         | Reads it in the backlog                | Feeds it: records an effort estimate          |
| PRODUCT-MANAGER | Reads it in the backlog                | Owns it: sets it from impact and effort       |
| ASSIGNEE        | Owns it: moves their issues through it | Reads it: their list is ordered by it         |

## Non-goals

Out of this slice. None of it should be built, stubbed, or modelled yet.

- Custom statuses or priorities, and any history of changes to them
- A computed or suggested priority
- Editing title, description, or impact after creation; deleting an issue
- Unassigning (an issue goes from unassigned to assigned, then only between assignees)
- Clearing a priority or an effort estimate once set (they can be changed, not removed)
- Comments, labels, due dates, attachments
- Projects, teams, or any grouping of issues
- Search, user-chosen filters or sort orders, pagination
- Notifications
- Sign-up, user management, roles, and permissions

## Assumptions

- Users already exist. Each has an `id`, a `name` and an email they sign in with. Development and test environments seed one per persona.
- Every request is made by a signed-in user. Signing in, signing out and the session are the platform's (`core/auth`, its requirements AUTH-R001 to R010); this app only asks it who is making a request (ADR-0004).
- All users can see all issues and can perform every action on any issue. Ownership in the table above is convention, not enforcement.

## Data model

**User**

| Field  | Type       | Notes        |
| ------ | ---------- | ------------ |
| `id`   | identifier |              |
| `name` | string     | Display name |

**Issue**

| Field         | Type         | Notes                                                            |
| ------------- | ------------ | ---------------------------------------------------------------- |
| `number`      | integer      | Sequential from 1, unique, never reused. Shown as `#12`.         |
| `title`       | string       | Required. 1–200 characters after trimming whitespace.            |
| `description` | string       | Optional. Up to 10,000 characters. Plain text.                   |
| `reporter`    | User         | Set to the current user at creation. Immutable.                  |
| `assignee`    | User or none | None at creation.                                                |
| `status`      | enum         | `open`, `in_progress`, `done`. `open` at creation.               |
| `priority`    | enum or none | `urgent`, `high`, `medium`, `low`. None at creation.             |
| `impact`      | enum or none | `high`, `medium`, `low`. Reporter's input. Set at creation only. |
| `effort`      | enum or none | `small`, `medium`, `large`. Triager's input. None at creation.   |
| `created_at`  | timestamp    | Set at creation. Immutable.                                      |

**Priority order**, used by every list: `urgent`, `high`, `medium`, `low`, with ties broken by `created_at`, oldest first.

## Creating issues

### ISSUES-R001: Creating an issue records it under a number

**Persona:** REPORTER
**Outcome:** A reporter knows the problem is saved and has a number to quote back to the customer.
**Kind:** behavior
**Status:** active

Creating an issue with a valid title saves it with the next sequential number, the current user as reporter, status `open`, no assignee, no priority, no effort, and the creation time. The response includes the issue and its number.

### ISSUES-R002: An issue needs a valid title

**Persona:** REPORTER
**Outcome:** A reporter is told exactly what to fix when a report cannot be saved, and no half-made issue is left behind.
**Kind:** behavior
**Status:** active

The title is trimmed of leading and trailing whitespace before saving. A title that is missing, empty or whitespace-only is rejected with a message naming the title field. A title over 200 characters or a description over 10,000 characters is rejected with a message stating the limit. A rejected request creates no issue and consumes no number.

### ISSUES-R003: A reporter can state customer impact

**Persona:** REPORTER, PRODUCT-MANAGER
**Outcome:** A product manager can see how badly customers are hurt without asking the reporter.
**Kind:** behavior
**Status:** active

An issue can be created with an impact of `high`, `medium` or `low`. Leaving it out is not an error and saves the issue with no impact. Any other value is rejected with a message listing the allowed values.

## Prioritizing

### ISSUES-R004: A triager can estimate effort

**Persona:** TRIAGER, PRODUCT-MANAGER
**Outcome:** A product manager can weigh the cost of a fix against its impact without asking the triager.
**Kind:** behavior
**Status:** active

An issue's effort can be set to `small`, `medium` or `large`, and setting it again replaces it. Any other value is rejected with a message listing the allowed values, leaving the issue unchanged. Setting effort does not change priority, status or assignee.

### ISSUES-R005: A product manager can set priority

**Persona:** PRODUCT-MANAGER
**Outcome:** A product manager decides what the team works on first.
**Kind:** behavior
**Status:** active

An issue's priority can be set to `urgent`, `high`, `medium` or `low`, and setting it again replaces it. It can be set at any status, whether or not impact or effort has been recorded. Any other value is rejected with a message listing the allowed values, leaving the issue unchanged. Setting priority does not change status or assignee.

### ISSUES-R006: Impact and effort are shown wherever priority is set

**Persona:** PRODUCT-MANAGER
**Outcome:** A product manager never prioritizes blind.
**Kind:** behavior
**Status:** active

Wherever a priority can be set, the issue's impact and effort are shown alongside it. One that has not been recorded is shown as explicitly not set.

### ISSUES-R007: Priority is only ever set by a person

**Persona:** PRODUCT-MANAGER
**Outcome:** A product manager can trust that every priority is a decision someone made.
**Kind:** behavior
**Status:** active

The system never sets or changes a priority on its own. Recording or changing impact or effort leaves priority as it was.

## Assigning

### ISSUES-R008: An issue can be assigned to any user

**Persona:** TRIAGER
**Outcome:** A triager can give an issue a clear owner.
**Kind:** behavior
**Status:** active

Any user can assign any issue to any existing user, including themselves, and the issue then shows that user as assignee. An unknown user is rejected with a message naming the assignee field, leaving the assignee unchanged. Assigning does not change status or priority.

### ISSUES-R009: An issue has at most one assignee

**Persona:** TRIAGER, ASSIGNEE
**Outcome:** There is never doubt about who owns an issue after a reassignment.
**Kind:** behavior
**Status:** active

Assigning an issue that already has an assignee replaces them. Assigning it to its current assignee succeeds and changes nothing.

## Status

### ISSUES-R010: An issue moves freely between statuses

**Persona:** ASSIGNEE
**Outcome:** An assignee can show where their work stands without being asked.
**Kind:** behavior
**Status:** active

An issue's status can be changed from any of `open`, `in_progress` and `done` to any other, which covers starting, finishing, putting work back and reopening. Setting the status it already has succeeds and changes nothing. Any other value is rejected with a message listing the allowed values, leaving the issue unchanged. Changing status does not change priority or assignee.

### ISSUES-R011: Work in progress has an owner

**Persona:** TRIAGER, ASSIGNEE
**Outcome:** A triager never finds an issue marked in progress that nobody is working on.
**Kind:** behavior
**Status:** active

Moving an unassigned issue to `in_progress` is rejected with a message saying the issue must be assigned first.

## Lists

### ISSUES-R012: My assigned list shows only my unfinished issues

**Persona:** ASSIGNEE
**Outcome:** An assignee sees exactly what they are on the hook for, with nothing stale.
**Kind:** behavior
**Status:** active

The list returns every issue whose assignee is the current user and whose status is not `done`, and no others. An issue reassigned away from the user or marked `done` no longer appears. One reassigned to the user, or reopened while assigned to them, does.

### ISSUES-R013: My assigned list is in priority order

**Persona:** ASSIGNEE
**Outcome:** An assignee always knows which issue to pick up next.
**Kind:** behavior
**Status:** active

The list is in priority order, with unprioritized issues last. Each entry shows number, title, status, priority, reporter name and creation time.

### ISSUES-R014: A reporter can list the issues they reported

**Persona:** REPORTER
**Outcome:** A reporter can tell a customer where their problem stands.
**Kind:** behavior
**Status:** active

The list returns every issue whose reporter is the current user, at any status including `done`, and no others, newest first. Each entry shows number, title, status, priority, assignee name or "Unassigned", and creation time.

### ISSUES-R015: The backlog lists every unfinished issue

**Persona:** PRODUCT-MANAGER, TRIAGER
**Outcome:** A product manager and a triager work from one view of everything still to be done.
**Kind:** behavior
**Status:** active

The backlog returns every issue whose status is not `done`, whoever reported it or is assigned to it. Each entry shows number, title, status, priority, impact, effort, reporter name, and assignee name or "Unassigned". A value that has not been recorded is shown as explicitly not set.

### ISSUES-R016: The backlog puts undecided issues first

**Persona:** PRODUCT-MANAGER
**Outcome:** A new issue that needs a priority is never buried under ones that have one.
**Kind:** behavior
**Status:** active

Unprioritized issues come first, oldest first. The rest follow in priority order.

### ISSUES-R017: An empty list says so

**Persona:** REPORTER, ASSIGNEE, PRODUCT-MANAGER, TRIAGER
**Outcome:** Nobody mistakes "nothing to show" for something being broken.
**Kind:** behavior
**Status:** active

A list with nothing to show returns an empty list and an explicit empty state, not an error: "No issues assigned to you", "You haven't reported any issues" or "No open issues".

## Errors

### ISSUES-R018: An unknown issue is reported as not found

**Persona:** TRIAGER, PRODUCT-MANAGER, ASSIGNEE
**Outcome:** A mistyped issue number is caught instead of silently changing nothing.
**Kind:** behavior
**Status:** active

Estimating effort, setting priority, assigning or changing status on an issue number that does not exist is rejected as not found.

## Identity

### ISSUES-R020: Nothing happens without a signed-in user

**Persona:** REPORTER, TRIAGER, PRODUCT-MANAGER, ASSIGNEE
**Outcome:** Every issue and every change to one can be traced to a person, so nobody finds work that came from nowhere.
**Kind:** behavior
**Status:** active
**Why:** ADR-0004

A request to create, change or list issues, or to list users, that carries no session, a session that has been signed out of, or a session that was not issued by sign-in, is rejected as unauthenticated and changes nothing. The database enforces the same rule with row-level security: without a known current user, no issue can be read, created or changed.

## Working through an agent

A person may do their work from their own AI assistant (Claude, ChatGPT, Codex, Gemini or another) instead of the screen. The assistant reaches the tracker through an MCP server or the `issues` command, and learns each persona's job from a skill.

### ISSUES-R021: Everything a person can do, their assistant can do

**Persona:** REPORTER, TRIAGER, PRODUCT-MANAGER, ASSIGNEE
**Outcome:** A person working in an AI assistant can do everything the tracker lets them do without opening the screen.
**Kind:** behavior
**Status:** active
**Why:** ADR-0009

Every operation in the HTTP contract, except one the contract marks `x-agent: false`, is offered as one MCP tool and as one `issues` command, each named after the operation. A tool and a command take the operation's arguments and return what the API returns.

### ISSUES-R022: An assistant acts as the person who signed in, and as nobody else

**Persona:** REPORTER, TRIAGER, PRODUCT-MANAGER, ASSIGNEE
**Outcome:** Every change an assistant makes carries the name of the person it worked for, and an assistant cannot do what that person cannot.
**Kind:** behavior
**Status:** active
**Why:** ADR-0009

A tool or a command runs with the session of the user who signed in with `issues login`, so an issue it creates has that user as reporter. With no session, or with one that has been signed out of, every tool and every command is refused as unauthenticated, says how to sign in, and changes nothing.

### ISSUES-R023: A refusal tells the assistant what to fix

**Persona:** REPORTER, TRIAGER, PRODUCT-MANAGER, ASSIGNEE
**Outcome:** A person is not handed a vague failure by their assistant; it corrects the request or says exactly what was refused.
**Kind:** behavior
**Status:** active

When the API refuses a request, the tool's result is marked as an error and the command exits with a non-zero code, and both carry the API's code, message and field unchanged. A call that leaves out a required argument, or gives one the operation does not have, is refused with a message naming it, before the API is asked.

### ISSUES-R024: The session stays with the person

**Persona:** REPORTER, TRIAGER, PRODUCT-MANAGER, ASSIGNEE
**Outcome:** A person can let an assistant act for them without handing it their password, and can take that back.
**Kind:** behavior
**Status:** active

`issues login` signs in through the API and saves the session in a file only that user can read. It never saves the password, takes it only from a terminal prompt or the `ISSUES_PASSWORD` environment variable, and is refused when neither is there. A wrong password saves nothing. `issues logout` ends the session at the API and removes the file.

### ISSUES-R025: Each persona has a skill for their job

**Persona:** REPORTER, TRIAGER, PRODUCT-MANAGER, ASSIGNEE
**Outcome:** A person can ask their assistant for their job in their own words, such as "what should I work on next?", and it knows the steps and the rules of this tracker.
**Kind:** behavior
**Status:** active

`user-skills/` holds one Agent Skill per persona. Each names the persona it serves and the tools it uses, and every tool it names exists. Only the product manager's skill uses the tool that sets a priority. `issues skills --install <directory>` copies them into an assistant's skills directory.

## Performance

### ISSUES-R019: Lists and changes stay fast under a team's load

**Persona:** REPORTER, TRIAGER, PRODUCT-MANAGER, ASSIGNEE
**Outcome:** Nobody waits on the tracker while a whole team is working in it.
**Kind:** performance
**Budget:** p95 response under 300 ms, 50 concurrent users
**Status:** active

Measured over the API with a backlog of 300 issues and a mix of list, create and set-priority requests.

## End-to-end check

The slice is done when this passes:

1. The reporter creates "Checkout button unresponsive on mobile" with impact `high`. It gets `#1`, status `open`, no assignee, no priority, no effort.
2. The reporter creates "Typo on pricing page" with impact `low`. It gets `#2`.
3. The product manager lists the backlog: `#1` then `#2`, both unprioritized, each showing its impact and effort not set.
4. The triager sets effort on `#1` to `small` and on `#2` to `small`.
5. The product manager sets `#2` to `low`, then `#1` to `urgent`. The backlog now lists `#1` then `#2`.
6. The assignee tries to move `#1` to `in_progress`: rejected, the issue is unassigned.
7. The triager assigns `#1` and `#2` to the assignee.
8. The assignee lists issues assigned to them: `#1` then `#2`.
9. The assignee moves `#1` to `in_progress`. The reporter lists issues they reported: `#2` then `#1`, with `#1` showing `in_progress`, `urgent` and its assignee.
10. The assignee moves `#1` to `done`. Their list shows only `#2`. The backlog shows only `#2`. The reporter's list still shows both, with `#1` as `done`.
11. The triager reassigns `#2` to the reporter. The assignee's list is empty. The reporter's assigned list shows `#2`.

## Open questions

Decisions made to keep the slice thin. Each is cheap to revisit.

- **Feedback is structured, not free text.** The reporter's feedback is `impact` and the triager's is `effort`, one value each. Neither can explain their reasoning, since comments are out of scope.
- **Impact is fixed at creation.** If the reporter omits it or the situation changes, it cannot be corrected, because editing is out of scope.
- **Priority ownership is not enforced.** The product manager owns priority by convention; anyone can set it. Enforcing it means introducing roles.
- **Status ownership is not enforced either.** Anyone can change any issue's status, not only its assignee.
- **Status changes are unrestricted.** Any status can move to any other. The only rule is that `in_progress` needs an assignee.
- **No unassign.** Once assigned, an issue always has an owner.
- **An assistant can set a priority.** ISSUES-R007 says the system never sets one on its own. The `set_priority` tool's description and the product manager's skill tell an assistant to record only what the person decided, but nothing can prove an assistant obeyed.
- **Only local assistants are served.** The MCP server runs on the person's machine (`issues mcp`, over stdio) with the session from `issues login`. An assistant that can only reach a server over the internet with OAuth, as ChatGPT does, cannot connect until `core/auth` can issue tokens to it.
- **Tools and commands have no performance budget of their own.** Each is one API request, covered by ISSUES-R019; the time to start the `issues` program is not measured.
- **Done issues are only visible to their reporter.** They leave the backlog and the assignee's list, and there is no archive view.
