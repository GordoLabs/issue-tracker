import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "vitest";
import type {
	Issue,
	IssueList as List,
	User,
	View,
} from "../../web/src/api.ts";
import { IssueList, NOT_SET, UNASSIGNED } from "../../web/src/IssueList.tsx";

const rosa: User = { id: "00000000-0000-4000-8000-000000000001", name: "Rosa" };
const asha: User = { id: "00000000-0000-4000-8000-000000000004", name: "Asha" };

const issue = (overrides: Partial<Issue> = {}): Issue => ({
	number: 1,
	title: "Checkout button unresponsive",
	description: null,
	status: "open",
	priority: null,
	impact: null,
	effort: null,
	reporter: rosa,
	assignee: null,
	created_at: "2026-11-29T10:15:00.000Z",
	...overrides,
});

const list = (...issues: Issue[]) => ({ issues, empty_message: null });

/** The list as React renders it, without a browser. */
const renderList = (view: View, issueList: List, users: User[]) =>
	renderToStaticMarkup(
		<IssueList
			view={view}
			list={issueList}
			users={users}
			onChange={() => {}}
		/>,
	);

/** The cells of one rendered row, by column heading. */
function cells(html: string, number: number): Record<string, string> {
	const row = html.match(
		new RegExp(`<tr data-issue="${number}">(.*?)</tr>`, "s"),
	)?.[1];
	assert.ok(row, `no row for #${number}`);
	return Object.fromEntries(
		[...row.matchAll(/<td data-column="([^"]+)">(.*?)<\/td>/gs)].map(
			([, heading, cell]) => [heading, cell],
		),
	);
}

const text = (html: string) =>
	html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");
/** What a select currently shows. */
const selected = (html: string) =>
	html.match(/<option [^>]*\bselected\b[^>]*>([^<]*)</)?.[1];

test("[ISSUES-R006] impact and effort sit beside the priority control, set or not", () => {
	const html = renderList(
		"backlog",
		list(
			issue(),
			issue({ number: 2, impact: "high", effort: "large", priority: "urgent" }),
		),
		[rosa, asha],
	);

	const unset = cells(html, 1);
	assert.match(
		unset.Priority,
		/<select data-field="priority" aria-label="Priority of #1"/,
	);
	assert.equal(selected(unset.Priority), NOT_SET);
	assert.equal(text(unset.Impact), NOT_SET);
	assert.equal(selected(unset.Effort), NOT_SET);

	const set = cells(html, 2);
	assert.equal(selected(set.Priority), "Urgent");
	assert.equal(text(set.Impact), "High");
	assert.equal(selected(set.Effort), "Large");

	// Priority can be set nowhere else.
	for (const view of ["assigned", "reported"] as const) {
		assert.doesNotMatch(
			renderList(view, list(issue()), [rosa, asha]),
			/data-field="priority"/,
		);
	}
});

test("[ISSUES-R013] the assigned list shows number, title, status, priority, reporter and creation time", () => {
	const html = renderList(
		"assigned",
		list(
			issue({
				number: 7,
				status: "in_progress",
				priority: "high",
				assignee: asha,
			}),
		),
		[rosa, asha],
	);
	const row = cells(html, 7);
	assert.deepEqual(Object.keys(row), [
		"#",
		"Title",
		"Status",
		"Priority",
		"Reporter",
		"Created",
	]);
	assert.equal(row["#"], "#7");
	assert.equal(row.Title, "Checkout button unresponsive");
	assert.equal(selected(row.Status), "In progress");
	assert.equal(text(row.Priority), "High");
	assert.equal(row.Reporter, "Rosa");
	assert.equal(text(row.Created), "2026-11-29 10:15");
});

test("[ISSUES-R014] the reported list names the assignee, or says Unassigned", () => {
	const html = renderList(
		"reported",
		list(
			issue(),
			issue({ number: 2, status: "done", priority: "low", assignee: asha }),
		),
		[rosa, asha],
	);
	assert.deepEqual(Object.keys(cells(html, 1)), [
		"#",
		"Title",
		"Status",
		"Priority",
		"Assignee",
		"Created",
	]);
	assert.equal(text(cells(html, 1).Assignee), UNASSIGNED);
	assert.equal(text(cells(html, 1).Priority), NOT_SET);
	assert.equal(text(cells(html, 2).Assignee), "Asha");
	assert.equal(text(cells(html, 2).Status), "Done");
});

test("[ISSUES-R015] the backlog shows every field, and what is not recorded as not set", () => {
	const html = renderList(
		"backlog",
		list(
			issue({ title: "<b>Bold</b> & brash" }),
			issue({
				number: 2,
				assignee: asha,
				impact: "low",
				effort: "small",
				priority: "medium",
			}),
		),
		[rosa, asha],
	);
	const unset = cells(html, 1);
	assert.deepEqual(Object.keys(unset), [
		"#",
		"Title",
		"Status",
		"Impact",
		"Effort",
		"Priority",
		"Reporter",
		"Assignee",
	]);
	assert.equal(unset.Title, "&lt;b&gt;Bold&lt;/b&gt; &amp; brash");
	assert.equal(selected(unset.Status), "Open");
	assert.equal(selected(unset.Priority), NOT_SET);
	assert.equal(text(unset.Impact), NOT_SET);
	assert.equal(selected(unset.Effort), NOT_SET);
	assert.equal(unset.Reporter, "Rosa");
	assert.equal(selected(unset.Assignee), UNASSIGNED);
	assert.equal(selected(cells(html, 2).Assignee), "Asha");
});

test("[ISSUES-R017] an empty list renders its message, not a table", () => {
	for (const [view, message] of [
		["assigned", "No issues assigned to you"],
		["reported", "You haven't reported any issues"],
		["backlog", "No open issues"],
	] as const) {
		const html = renderList(view, { issues: [], empty_message: message }, [
			rosa,
		]);
		assert.equal(text(html), message);
		assert.doesNotMatch(html, /<table/);
	}
});
