import type { Db, User } from "./db.ts";
import { ApiError, invalid, notFound } from "./errors.ts";
import { isUuid, type NewIssue } from "./validation.ts";

export interface Issue {
	number: number;
	title: string;
	description: string | null;
	status: string;
	priority: string | null;
	impact: string | null;
	effort: string | null;
	reporter: User;
	assignee: User | null;
	created_at: string;
}

export interface IssueList {
	issues: Issue[];
	empty_message: string | null;
}

interface Row {
	number: number;
	title: string;
	description: string | null;
	status: string;
	priority: string | null;
	impact: string | null;
	effort: string | null;
	created_at: Date;
	reporter_id: string;
	reporter_name: string;
	assignee_id: string | null;
	assignee_name: string | null;
}

/** Issues from `source` (the table or a CTE) with reporter and assignee names. */
const select = (source: string) => `
	SELECT i.number, i.title, i.description, i.status, i.priority, i.impact,
		i.effort, i.created_at, i.reporter_id, r.name AS reporter_name,
		i.assignee_id, a.name AS assignee_name
	FROM ${source} i
	JOIN issue_tracker.users r ON r.id = i.reporter_id
	LEFT JOIN issue_tracker.users a ON a.id = i.assignee_id`;

const toIssue = (row: Row): Issue => ({
	number: row.number,
	title: row.title,
	description: row.description,
	status: row.status,
	priority: row.priority,
	impact: row.impact,
	effort: row.effort,
	reporter: { id: row.reporter_id, name: row.reporter_name },
	assignee:
		row.assignee_id === null || row.assignee_name === null
			? null
			: { id: row.assignee_id, name: row.assignee_name },
	created_at: row.created_at.toISOString(),
});

const pgError = (error: unknown): { code?: string; constraint?: string } =>
	typeof error === "object" && error !== null ? error : {};

export async function listUsers(db: Db): Promise<User[]> {
	const { rows } = await db.query<User>(
		"SELECT id, name FROM issue_tracker.users ORDER BY name, id",
	);
	return rows;
}

/** The database sets number, reporter, status and creation time. */
export async function createIssue(db: Db, input: NewIssue): Promise<Issue> {
	const { rows } = await db.query<Row>(
		`WITH created AS (
			INSERT INTO issue_tracker.issues (title, description, impact)
			VALUES ($1, $2, $3)
			RETURNING *
		) ${select("created")}`,
		[input.title, input.description, input.impact],
	);
	return toIssue(rows[0]);
}

const COLUMNS = {
	effort: "effort",
	priority: "priority",
	assignee: "assignee_id",
	status: "status",
} as const;

/** Sets one field on one issue and leaves every other field as it was. */
export async function setField(
	db: Db,
	number: string,
	field: keyof typeof COLUMNS,
	value: string,
): Promise<Issue> {
	// Anything that is not a positive int4 cannot be an issue number.
	if (!/^[1-9]\d{0,8}$/.test(number)) throw notFound(`no issue #${number}`);
	if (field === "assignee" && !isUuid(value)) throw unknownAssignee();
	try {
		const { rows } = await db.query<Row>(
			`WITH changed AS (
				UPDATE issue_tracker.issues SET ${COLUMNS[field]} = $2
				WHERE number = $1
				RETURNING *
			) ${select("changed")}`,
			[Number(number), value],
		);
		if (rows.length === 0) throw notFound(`no issue #${number}`);
		return toIssue(rows[0]);
	} catch (error) {
		const { code, constraint } = pgError(error);
		if (code === "23503") throw unknownAssignee();
		if (code === "23514" && constraint === "in_progress_needs_assignee") {
			throw new ApiError(
				409,
				"unassigned",
				"the issue must be assigned first, before it can be in progress",
				"status",
			);
		}
		throw error;
	}
}

const unknownAssignee = () =>
	invalid("assignee", "assignee must be the id of an existing user");

async function list(
	db: Db,
	where: string,
	orderBy: string,
	parameters: unknown[],
	emptyMessage: string,
): Promise<IssueList> {
	const { rows } = await db.query<Row>(
		`${select("issue_tracker.issues")} WHERE ${where} ORDER BY ${orderBy}`,
		parameters,
	);
	return {
		issues: rows.map(toIssue),
		empty_message: rows.length === 0 ? emptyMessage : null,
	};
}

/** Unfinished issues assigned to the user, in priority order, unprioritized last. */
export const assignedTo = (db: Db, user: User) =>
	list(
		db,
		"i.assignee_id = $1 AND i.status <> 'done'",
		"i.priority NULLS LAST, i.created_at, i.number",
		[user.id],
		"No issues assigned to you",
	);

/** Every issue the user reported, at any status, newest first. */
export const reportedBy = (db: Db, user: User) =>
	list(
		db,
		"i.reporter_id = $1",
		"i.created_at DESC, i.number DESC",
		[user.id],
		"You haven't reported any issues",
	);

/** Every unfinished issue: unprioritized first, oldest first, then by priority. */
export const backlog = (db: Db) =>
	list(
		db,
		"i.status <> 'done'",
		"i.priority NULLS FIRST, i.created_at, i.number",
		[],
		"No open issues",
	);
