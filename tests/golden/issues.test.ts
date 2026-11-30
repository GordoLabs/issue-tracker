import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, test } from "vitest";
import { DEV_USERS } from "../../deploy/dev-seed/users.ts";
import {
	DEV_PASSWORD,
	type Harness,
	type Issue,
	numbers,
	startHarness,
	type User,
} from "../helpers.ts";

let h: Harness;
beforeAll(async () => {
	h = await startHarness();
});
afterAll(() => h?.close());
beforeEach(() => h.reset());

/** Creates an issue as the reporter and returns it. */
async function create(title: string, extra: object = {}): Promise<Issue> {
	const reply = await h.as(h.reporter).post("/api/issues", { title, ...extra });
	assert.equal(reply.status, 201);
	return reply.body;
}

async function set(
	user: User,
	number: number,
	field: "effort" | "priority" | "assignee" | "status",
	value: string,
): Promise<Issue> {
	const reply = await h
		.as(user)
		.put(`/api/issues/${number}/${field}`, { [field]: value });
	assert.equal(reply.status, 200, JSON.stringify(reply.body));
	return reply.body;
}

/** The issue as the backlog shows it. */
async function inBacklog(number: number): Promise<Issue> {
	const { body } = await h.as(h.productManager).get("/api/issues/backlog");
	const issue = body.issues.find((each: Issue) => each.number === number);
	assert.ok(issue, `#${number} is not in the backlog`);
	return issue;
}

const backlog = async () =>
	(await h.as(h.productManager).get("/api/issues/backlog")).body;
const assignedTo = async (user: User) =>
	(await h.as(user).get("/api/issues/assigned-to-me")).body;
const reportedBy = async (user: User) =>
	(await h.as(user).get("/api/issues/reported-by-me")).body;

test("[ISSUES-R001] creating an issue saves it under the next number", async () => {
	const before = Date.now();
	const first = await create("Checkout button unresponsive");
	assert.equal(first.number, 1);
	assert.equal(first.title, "Checkout button unresponsive");
	assert.deepEqual(first.reporter, h.reporter);
	assert.equal(first.status, "open");
	assert.equal(first.assignee, null);
	assert.equal(first.priority, null);
	assert.equal(first.effort, null);
	const created = Date.parse(first.created_at);
	assert.ok(created >= before - 1000 && created <= Date.now() + 1000);

	const second = await create("Typo on pricing page");
	assert.equal(second.number, 2);
	assert.deepEqual(await inBacklog(1), first);
});

test("[ISSUES-R002] an issue needs a valid title, and a rejected one uses no number", async () => {
	const reporter = h.as(h.reporter);
	assert.equal((await create("  padded title \n")).title, "padded title");

	for (const body of [{}, { title: "" }, { title: " \t\n " }, { title: 7 }]) {
		const reply = await reporter.post("/api/issues", body);
		assert.equal(reply.status, 422);
		assert.equal(reply.body.error.field, "title");
		assert.match(reply.body.error.message, /title/);
	}

	for (const body of [
		{ title: "Nul\u0000 in title" },
		{ title: "Fine", description: "Nul\u0000 in description" },
	]) {
		assert.equal((await reporter.post("/api/issues", body)).status, 422);
	}

	const longTitle = await reporter.post("/api/issues", {
		title: "x".repeat(201),
	});
	assert.equal(longTitle.status, 422);
	assert.match(longTitle.body.error.message, /200/);
	assert.equal((await create("y".repeat(200))).number, 2);

	const longDescription = await reporter.post("/api/issues", {
		title: "Fine",
		description: "x".repeat(10_001),
	});
	assert.equal(longDescription.status, 422);
	assert.match(longDescription.body.error.message, /10,000/);

	const next = await create("Next", { description: "x".repeat(10_000) });
	assert.equal(next.number, 3, "rejected requests consumed no number");
	assert.deepEqual(numbers(await reportedBy(h.reporter)), [3, 2, 1]);
});

test("[ISSUES-R003] a reporter can state customer impact, or leave it out", async () => {
	for (const impact of ["high", "medium", "low"]) {
		assert.equal((await create(`Impact ${impact}`, { impact })).impact, impact);
	}
	assert.equal((await create("No impact")).impact, null);

	const reply = await h
		.as(h.reporter)
		.post("/api/issues", { title: "Bad impact", impact: "critical" });
	assert.equal(reply.status, 422);
	assert.equal(reply.body.error.field, "impact");
	assert.match(reply.body.error.message, /high, medium, low/);
	assert.equal((await backlog()).issues.length, 4);
});

test("[ISSUES-R004] a triager can estimate effort and change the estimate", async () => {
	const issue = await create("Slow search");
	await set(h.triager, 1, "assignee", h.assignee.id);
	await set(h.productManager, 1, "priority", "high");
	const before = await inBacklog(1);

	for (const effort of ["small", "medium", "large"]) {
		const changed = await set(h.triager, issue.number, "effort", effort);
		assert.deepEqual(changed, { ...before, effort });
	}

	const reply = await h
		.as(h.triager)
		.put("/api/issues/1/effort", { effort: "huge" });
	assert.equal(reply.status, 422);
	assert.equal(reply.body.error.field, "effort");
	assert.match(reply.body.error.message, /small, medium, large/);
	assert.deepEqual(await inBacklog(1), { ...before, effort: "large" });
});

test("[ISSUES-R005] a product manager can set priority at any status, with or without impact and effort", async () => {
	await create("No impact, no effort");
	await set(h.triager, 1, "assignee", h.assignee.id);

	for (const [status, priority] of [
		["open", "low"],
		["in_progress", "medium"],
		["done", "high"],
		["open", "urgent"],
	]) {
		const before = await set(h.assignee, 1, "status", status);
		const changed = await set(h.productManager, 1, "priority", priority);
		assert.deepEqual(changed, { ...before, priority });
	}

	const reply = await h
		.as(h.productManager)
		.put("/api/issues/1/priority", { priority: "critical" });
	assert.equal(reply.status, 422);
	assert.equal(reply.body.error.field, "priority");
	assert.match(reply.body.error.message, /urgent, high, medium, low/);
	assert.equal((await inBacklog(1)).priority, "urgent");
});

test("[ISSUES-R007] priority is only ever set by a person", async () => {
	assert.equal(
		(await create("High impact", { impact: "high" })).priority,
		null,
	);
	assert.equal((await set(h.triager, 1, "effort", "small")).priority, null);
	await set(h.triager, 1, "assignee", h.assignee.id);
	await set(h.assignee, 1, "status", "in_progress");
	assert.equal((await inBacklog(1)).priority, null);

	await set(h.productManager, 1, "priority", "low");
	assert.equal((await set(h.triager, 1, "effort", "large")).priority, "low");
	assert.equal((await inBacklog(1)).priority, "low");
});

test("[ISSUES-R008] an issue can be assigned to any user, and only to a user", async () => {
	await create("Needs an owner");
	await set(h.productManager, 1, "priority", "medium");
	const before = await inBacklog(1);

	const assigned = await set(h.triager, 1, "assignee", h.assignee.id);
	assert.deepEqual(assigned, { ...before, assignee: h.assignee });
	// Anyone can assign, including to themselves.
	const self = await set(h.reporter, 1, "assignee", h.reporter.id);
	assert.deepEqual(self.assignee, h.reporter);

	for (const assignee of [
		"00000000-0000-4000-8000-00000000ffff",
		"not-an-id",
		undefined,
	]) {
		const reply = await h
			.as(h.triager)
			.put("/api/issues/1/assignee", { assignee });
		assert.equal(reply.status, 422);
		assert.equal(reply.body.error.field, "assignee");
		assert.match(reply.body.error.message, /assignee/);
	}
	assert.deepEqual(await inBacklog(1), { ...before, assignee: h.reporter });
});

test("[ISSUES-R009] assigning again replaces the assignee", async () => {
	await create("Changes hands");
	await set(h.triager, 1, "assignee", h.assignee.id);
	const replaced = await set(h.triager, 1, "assignee", h.triager.id);
	assert.deepEqual(replaced.assignee, h.triager);

	const same = await set(h.triager, 1, "assignee", h.triager.id);
	assert.deepEqual(same, replaced);
	assert.deepEqual(numbers(await assignedTo(h.assignee)), []);
	assert.deepEqual(numbers(await assignedTo(h.triager)), [1]);
});

test("[ISSUES-R010] an issue moves freely between statuses", async () => {
	await create("Moves around");
	await set(h.triager, 1, "assignee", h.assignee.id);
	await set(h.productManager, 1, "priority", "high");
	const statuses = ["open", "in_progress", "done"];

	for (const from of statuses) {
		for (const to of statuses) {
			const before = await set(h.assignee, 1, "status", from);
			const changed = await set(h.assignee, 1, "status", to);
			assert.deepEqual(changed, { ...before, status: to }, `${from} to ${to}`);
		}
	}

	await set(h.assignee, 1, "status", "open");
	const reply = await h
		.as(h.assignee)
		.put("/api/issues/1/status", { status: "closed" });
	assert.equal(reply.status, 422);
	assert.equal(reply.body.error.field, "status");
	assert.match(reply.body.error.message, /open, in_progress, done/);
	const issue = await inBacklog(1);
	assert.equal(issue.status, "open");
	assert.equal(issue.priority, "high");
	assert.deepEqual(issue.assignee, h.assignee);
});

test("[ISSUES-R011] an unassigned issue cannot be in progress", async () => {
	await create("Nobody on it");
	for (const from of ["open", "done"]) {
		await set(h.assignee, 1, "status", from);
		const reply = await h
			.as(h.assignee)
			.put("/api/issues/1/status", { status: "in_progress" });
		assert.equal(reply.status, 409);
		assert.match(reply.body.error.message, /must be assigned first/);
		const { issues } = await reportedBy(h.reporter);
		assert.equal(issues[0].status, from);
	}
});

test("[ISSUES-R012] my assigned list shows only my unfinished issues", async () => {
	for (const title of ["Mine", "Mine too", "Someone else's", "Nobody's"]) {
		await create(title);
	}
	await set(h.triager, 1, "assignee", h.assignee.id);
	await set(h.triager, 2, "assignee", h.assignee.id);
	await set(h.triager, 3, "assignee", h.triager.id);
	assert.deepEqual(numbers(await assignedTo(h.assignee)), [1, 2]);

	await set(h.assignee, 1, "status", "done");
	await set(h.triager, 2, "assignee", h.triager.id);
	assert.deepEqual(numbers(await assignedTo(h.assignee)), []);

	await set(h.assignee, 1, "status", "open"); // reopened while assigned
	await set(h.triager, 3, "assignee", h.assignee.id); // reassigned to me
	assert.deepEqual(numbers(await assignedTo(h.assignee)), [1, 3]);
});

test("[ISSUES-R013] my assigned list is in priority order, unprioritized last", async () => {
	const priorities = ["low", null, "urgent", "high", "urgent", null, "medium"];
	for (const [index, priority] of priorities.entries()) {
		await create(`Issue ${index + 1}`);
		await set(h.triager, index + 1, "assignee", h.assignee.id);
		if (priority) await set(h.productManager, index + 1, "priority", priority);
	}
	const list = await assignedTo(h.assignee);
	assert.deepEqual(numbers(list), [3, 5, 4, 7, 1, 2, 6]);

	const entry = list.issues[0];
	assert.equal(entry.number, 3);
	assert.equal(entry.title, "Issue 3");
	assert.equal(entry.status, "open");
	assert.equal(entry.priority, "urgent");
	assert.equal(entry.reporter.name, h.reporter.name);
	assert.ok(!Number.isNaN(Date.parse(entry.created_at)));
});

test("[ISSUES-R014] a reporter can list the issues they reported, newest first", async () => {
	await create("Oldest");
	await create("Middle");
	await h.as(h.triager).post("/api/issues", { title: "Not mine" });
	await create("Newest");
	await set(h.triager, 1, "assignee", h.assignee.id);
	await set(h.productManager, 1, "priority", "urgent");
	await set(h.assignee, 1, "status", "done");

	const list = await reportedBy(h.reporter);
	assert.deepEqual(numbers(list), [4, 2, 1]);
	const [newest, , oldest] = list.issues;
	assert.equal(newest.title, "Newest");
	assert.equal(newest.assignee, null);
	assert.equal(newest.priority, null);
	assert.equal(oldest.status, "done");
	assert.equal(oldest.priority, "urgent");
	assert.equal(oldest.assignee?.name, h.assignee.name);
	assert.ok(!Number.isNaN(Date.parse(oldest.created_at)));
	assert.deepEqual(numbers(await reportedBy(h.triager)), [3]);
});

test("[ISSUES-R015] the backlog lists every unfinished issue, whoever it belongs to", async () => {
	await create("Reported by the reporter", { impact: "high" });
	await h
		.as(h.triager)
		.post("/api/issues", { title: "Reported by the triager" });
	await create("In progress");
	await create("Finished");
	await set(h.triager, 3, "assignee", h.assignee.id);
	await set(h.assignee, 3, "status", "in_progress");
	await set(h.assignee, 4, "status", "done");
	await set(h.triager, 3, "effort", "medium");
	await set(h.productManager, 3, "priority", "low");

	// The same list for everyone.
	const list = await backlog();
	assert.deepEqual(
		list,
		(await h.as(h.assignee).get("/api/issues/backlog")).body,
	);
	assert.deepEqual(numbers(list).sort(), [1, 2, 3]);

	const byNumber = new Map<number, Issue>(
		list.issues.map((issue: Issue) => [issue.number, issue]),
	);
	const inProgress = byNumber.get(3);
	assert.deepEqual(
		[
			inProgress?.title,
			inProgress?.status,
			inProgress?.priority,
			inProgress?.impact,
			inProgress?.effort,
			inProgress?.reporter,
			inProgress?.assignee,
		],
		[
			"In progress",
			"in_progress",
			"low",
			null,
			"medium",
			h.reporter,
			h.assignee,
		],
	);
	// Not recorded is an explicit null, never a missing field.
	const untouched = byNumber.get(2);
	assert.equal(untouched?.reporter.name, h.triager.name);
	for (const field of ["priority", "impact", "effort", "assignee"] as const) {
		assert.ok(untouched && field in untouched);
		assert.equal(untouched[field], null);
	}
	assert.equal(byNumber.get(1)?.impact, "high");
});

test("[ISSUES-R016] the backlog puts undecided issues first, then priority order", async () => {
	const priorities = ["low", null, "urgent", "high", "urgent", null, "medium"];
	for (const [index, priority] of priorities.entries()) {
		await create(`Issue ${index + 1}`);
		if (priority) await set(h.productManager, index + 1, "priority", priority);
	}
	assert.deepEqual(numbers(await backlog()), [2, 6, 3, 5, 4, 7, 1]);
});

test("[ISSUES-R017] an empty list says so instead of failing", async () => {
	for (const [path, message] of [
		["/api/issues/assigned-to-me", "No issues assigned to you"],
		["/api/issues/reported-by-me", "You haven't reported any issues"],
		["/api/issues/backlog", "No open issues"],
	]) {
		const reply = await h.as(h.assignee).get(path);
		assert.equal(reply.status, 200);
		assert.deepEqual(reply.body, { issues: [], empty_message: message });
	}
	await create("Something to show");
	assert.equal((await backlog()).empty_message, null);
});

test("[ISSUES-R018] an unknown issue number is reported as not found", async () => {
	await create("The only issue");
	for (const number of ["2", "0", "999999999999", "abc"]) {
		for (const [field, value] of [
			["effort", "small"],
			["priority", "high"],
			["assignee", h.assignee.id],
			["status", "done"],
		]) {
			const reply = await h
				.as(h.triager)
				.put(`/api/issues/${number}/${field}`, { [field]: value });
			assert.equal(reply.status, 404, `${field} on #${number}`);
			assert.equal(reply.body.error.code, "not_found");
		}
	}
	const issue = await inBacklog(1);
	assert.equal(issue.status, "open");
	assert.equal(issue.assignee, null);
});

test("[ISSUES-R020] without a signed-in user, nothing is visible and nothing changes", async () => {
	await create("Private to known users");
	const stranger = { id: "00000000-0000-4000-8000-00000000ffff" };

	// A session someone signed out of, and one whose signature is made up.
	const left = await h.signIn(DEV_USERS[0].email, DEV_PASSWORD);
	assert.equal(left.status, 200);
	assert.equal((await h.withCookie(left.cookie).get("/api/users")).status, 200);
	await h.signOut(left.cookie);
	const forged = h.cookieOf(h.reporter).replace(/\.[^.;]+$/, ".Zm9yZ2Vk");
	assert.notEqual(forged, h.cookieOf(h.reporter));
	assert.equal(
		(await h.signIn(DEV_USERS[0].email, "not the password")).status,
		401,
	);

	for (const client of [
		h.as(null),
		h.withCookie(left.cookie),
		h.withCookie(forged),
		h.withCookie(`x-user-id=${h.reporter.id}`),
	]) {
		for (const reply of [
			await client.get("/api/issues/backlog"),
			await client.get("/api/users"),
			await client.post("/api/issues", { title: "Sneaked in" }),
			await client.put("/api/issues/1/status", { status: "done" }),
		]) {
			assert.equal(reply.status, 401);
			assert.equal(reply.body.error.code, "unauthenticated");
		}
	}

	// The database enforces it too, whatever the API does: with no current
	// user (or an unknown one) the API's role sees no issue and can add none.
	await h.asAppRole(async (db) => {
		for (const userId of ["", stranger.id]) {
			await db.query("BEGIN");
			await db.query("SELECT set_config('app.current_user_id', $1, true)", [
				userId,
			]);
			const seen = await db.query("SELECT number FROM issue_tracker.issues");
			assert.equal(seen.rowCount, 0);
			const changed = await db.query(
				"UPDATE issue_tracker.issues SET status = 'done'",
			);
			assert.equal(changed.rowCount, 0);
			await assert.rejects(
				db.query(
					"INSERT INTO issue_tracker.issues (title) VALUES ('Sneaked in')",
				),
				/row-level security|null value/,
			);
			await db.query("ROLLBACK");
		}

		// Even a known user cannot rewrite history or delete through this role.
		for (const statement of [
			"UPDATE issue_tracker.issues SET title = 'Rewritten'",
			"UPDATE issue_tracker.issues SET reporter_id = assignee_id",
			"DELETE FROM issue_tracker.issues",
			"INSERT INTO issue_tracker.issues (title, number) VALUES ('Numbered', 99)",
		]) {
			await db.query("BEGIN");
			await db.query("SELECT set_config('app.current_user_id', $1, true)", [
				h.reporter.id,
			]);
			await assert.rejects(db.query(statement), /permission denied/, statement);
			await db.query("ROLLBACK");
		}
	});

	const list = await backlog();
	assert.deepEqual(numbers(list), [1]);
	assert.equal(list.issues[0].title, "Private to known users");
	assert.equal(list.issues[0].status, "open");
});

test("[ISSUES-R001] [ISSUES-R012] [ISSUES-R016] the end-to-end check passes", async () => {
	const { reporter, triager, productManager, assignee } = h;

	// 1, 2
	const one = await create("Checkout button unresponsive on mobile", {
		impact: "high",
	});
	assert.deepEqual(
		[one.number, one.status, one.assignee, one.priority, one.effort],
		[1, "open", null, null, null],
	);
	assert.equal(
		(await create("Typo on pricing page", { impact: "low" })).number,
		2,
	);

	// 3
	let list = await backlog();
	assert.deepEqual(numbers(list), [1, 2]);
	assert.deepEqual(
		list.issues.map((issue: Issue) => [
			issue.priority,
			issue.impact,
			issue.effort,
		]),
		[
			[null, "high", null],
			[null, "low", null],
		],
	);

	// 4, 5
	await set(triager, 1, "effort", "small");
	await set(triager, 2, "effort", "small");
	await set(productManager, 2, "priority", "low");
	await set(productManager, 1, "priority", "urgent");
	assert.deepEqual(numbers(await backlog()), [1, 2]);

	// 6
	const early = await h
		.as(assignee)
		.put("/api/issues/1/status", { status: "in_progress" });
	assert.equal(early.status, 409);

	// 7, 8
	await set(triager, 1, "assignee", assignee.id);
	await set(triager, 2, "assignee", assignee.id);
	assert.deepEqual(numbers(await assignedTo(assignee)), [1, 2]);

	// 9
	await set(assignee, 1, "status", "in_progress");
	list = await reportedBy(reporter);
	assert.deepEqual(numbers(list), [2, 1]);
	assert.equal(list.issues[1].status, "in_progress");
	assert.equal(list.issues[1].priority, "urgent");
	assert.deepEqual(list.issues[1].assignee, assignee);

	// 10
	await set(assignee, 1, "status", "done");
	assert.deepEqual(numbers(await assignedTo(assignee)), [2]);
	assert.deepEqual(numbers(await backlog()), [2]);
	list = await reportedBy(reporter);
	assert.deepEqual(numbers(list), [2, 1]);
	assert.equal(list.issues[1].status, "done");

	// 11
	await set(triager, 2, "assignee", reporter.id);
	assert.deepEqual(await assignedTo(assignee), {
		issues: [],
		empty_message: "No issues assigned to you",
	});
	assert.deepEqual(numbers(await assignedTo(reporter)), [2]);
});
