// @ts-check
// Pure rendering for the issues screen: data in, HTML out. No DOM access, so
// the golden tests can import it.

/**
 * @typedef {{ id: string, name: string }} User
 * @typedef {{
 *   number: number, title: string, description: string | null, status: string,
 *   priority: string | null, impact: string | null, effort: string | null,
 *   reporter: User, assignee: User | null, created_at: string
 * }} Issue
 * @typedef {{ issues: Issue[], empty_message: string | null }} IssueList
 * @typedef {"backlog" | "assigned" | "reported"} View
 */

export const NOT_SET = "Not set";
export const UNASSIGNED = "Unassigned";

const STATUSES = ["open", "in_progress", "done"];
const PRIORITIES = ["urgent", "high", "medium", "low"];
const EFFORTS = ["small", "medium", "large"];

/** @type {Record<string, string>} */
const ESCAPES = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

/** @param {unknown} text */
export const escapeHtml = (text) =>
	String(text).replace(/[&<>"']/g, (char) => ESCAPES[char]);

/** `in_progress` reads as "In progress". @param {string} value */
export const label = (value) =>
	(value.charAt(0).toUpperCase() + value.slice(1)).replaceAll("_", " ");

/** A recorded value, or an explicit "Not set". @param {string | null} value */
const valueOrNotSet = (value) =>
	value === null
		? `<span class="not-set">${NOT_SET}</span>`
		: escapeHtml(label(value));

/** @param {string} iso */
const date = (iso) =>
	`<time datetime="${escapeHtml(iso)}">${escapeHtml(iso.slice(0, 16).replace("T", " "))}</time>`;

/**
 * A select that saves one field of one issue when changed. With no current
 * value it shows `placeholder`, which cannot be chosen again: values are
 * changed, never cleared.
 * @param {Issue} issue
 * @param {string} field
 * @param {{ value: string, text: string }[]} options
 * @param {string | null} current
 * @param {string} placeholder
 */
function fieldSelect(issue, field, options, current, placeholder) {
	const none =
		current === null
			? `<option value="" selected disabled>${escapeHtml(placeholder)}</option>`
			: "";
	const choices = options
		.map(
			({ value, text }) =>
				`<option value="${escapeHtml(value)}"${value === current ? " selected" : ""}>${escapeHtml(text)}</option>`,
		)
		.join("");
	return `<select data-number="${issue.number}" data-field="${field}" aria-label="${escapeHtml(label(field))} of #${issue.number}">${none}${choices}</select>`;
}

/** @param {string[]} values */
const enumOptions = (values) =>
	values.map((value) => ({ value, text: label(value) }));

/**
 * The columns of each list. Priority can be set only in the backlog, so that
 * is where impact and effort sit beside it.
 * @type {Record<View, { heading: string, cell: (issue: Issue, users: User[]) => string }[]>}
 */
const COLUMNS = {
	backlog: [
		{ heading: "#", cell: (issue) => `#${issue.number}` },
		{ heading: "Title", cell: (issue) => escapeHtml(issue.title) },
		{
			heading: "Status",
			cell: (issue) =>
				fieldSelect(issue, "status", enumOptions(STATUSES), issue.status, ""),
		},
		{ heading: "Impact", cell: (issue) => valueOrNotSet(issue.impact) },
		{
			heading: "Effort",
			cell: (issue) =>
				fieldSelect(
					issue,
					"effort",
					enumOptions(EFFORTS),
					issue.effort,
					NOT_SET,
				),
		},
		{
			heading: "Priority",
			cell: (issue) =>
				fieldSelect(
					issue,
					"priority",
					enumOptions(PRIORITIES),
					issue.priority,
					NOT_SET,
				),
		},
		{ heading: "Reporter", cell: (issue) => escapeHtml(issue.reporter.name) },
		{
			heading: "Assignee",
			cell: (issue, users) =>
				fieldSelect(
					issue,
					"assignee",
					users.map((user) => ({ value: user.id, text: user.name })),
					issue.assignee?.id ?? null,
					UNASSIGNED,
				),
		},
	],
	assigned: [
		{ heading: "#", cell: (issue) => `#${issue.number}` },
		{ heading: "Title", cell: (issue) => escapeHtml(issue.title) },
		{
			heading: "Status",
			cell: (issue) =>
				fieldSelect(issue, "status", enumOptions(STATUSES), issue.status, ""),
		},
		{ heading: "Priority", cell: (issue) => valueOrNotSet(issue.priority) },
		{ heading: "Reporter", cell: (issue) => escapeHtml(issue.reporter.name) },
		{ heading: "Created", cell: (issue) => date(issue.created_at) },
	],
	reported: [
		{ heading: "#", cell: (issue) => `#${issue.number}` },
		{ heading: "Title", cell: (issue) => escapeHtml(issue.title) },
		{ heading: "Status", cell: (issue) => escapeHtml(label(issue.status)) },
		{ heading: "Priority", cell: (issue) => valueOrNotSet(issue.priority) },
		{
			heading: "Assignee",
			cell: (issue) =>
				issue.assignee === null
					? `<span class="not-set">${UNASSIGNED}</span>`
					: escapeHtml(issue.assignee.name),
		},
		{ heading: "Created", cell: (issue) => date(issue.created_at) },
	],
};

/**
 * One list as a table, or its empty state.
 * @param {View} view
 * @param {IssueList} list
 * @param {User[]} users
 */
export function renderList(view, list, users) {
	if (list.issues.length === 0) {
		return `<p class="empty">${escapeHtml(list.empty_message ?? "")}</p>`;
	}
	const columns = COLUMNS[view];
	const head = columns
		.map((column) => `<th scope="col">${column.heading}</th>`)
		.join("");
	const rows = list.issues
		.map(
			(issue) =>
				`<tr data-issue="${issue.number}">${columns
					.map(
						(column) =>
							`<td data-column="${column.heading}">${column.cell(issue, users)}</td>`,
					)
					.join("")}</tr>`,
		)
		.join("");
	return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}
