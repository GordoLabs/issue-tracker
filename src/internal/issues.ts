import { and, asc, desc, eq, ne, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type {
	SchemaIssue,
	SchemaIssueList,
} from "../../contracts/openapi.gen.ts";
import type { Database, Db, User } from "./db.ts";
import { ApiError, invalid, notFound } from "./errors.ts";
import { issues, newIssues, users } from "./schema.ts";
import { isUuid, type NewIssue } from "./validation.ts";

export type Issue = SchemaIssue;
export type IssueList = SchemaIssueList;

const reporter = alias(users, "reporter");
const assignee = alias(users, "assignee");

/** Issues with reporter and assignee names, shaped as the contract's `Issue`. */
async function select(
	db: Db,
	where: SQL | undefined,
	...orderBy: SQL[]
): Promise<Issue[]> {
	const rows = await db
		.select({
			number: issues.number,
			title: issues.title,
			description: issues.description,
			status: issues.status,
			priority: issues.priority,
			impact: issues.impact,
			effort: issues.effort,
			reporter: { id: reporter.id, name: reporter.name },
			assigneeId: assignee.id,
			assigneeName: assignee.name,
			createdAt: issues.createdAt,
		})
		.from(issues)
		.innerJoin(reporter, eq(reporter.id, issues.reporterId))
		.leftJoin(assignee, eq(assignee.id, issues.assigneeId))
		.where(where)
		.orderBy(...orderBy);
	return rows.map(({ assigneeId, assigneeName, createdAt, ...issue }) => ({
		...issue,
		assignee:
			assigneeId === null || assigneeName === null
				? null
				: { id: assigneeId, name: assigneeName },
		created_at: createdAt.toISOString(),
	}));
}

/** Drizzle wraps the driver's error; the Postgres code is on the cause. */
function pgError(error: unknown): { code?: string; constraint?: string } {
	const cause = (error as { cause?: unknown } | null)?.cause ?? error;
	return typeof cause === "object" && cause !== null ? cause : {};
}

export function listUsers(database: Database): Promise<User[]> {
	return database
		.select({ id: users.id, name: users.name })
		.from(users)
		.orderBy(asc(users.name), asc(users.id));
}

/**
 * The database sets number, reporter, status and creation time, and the
 * insert returns them. One statement on purpose: the insert locks the issue
 * counter until commit, so every extra round trip here would be time every
 * other creation spends waiting.
 */
export async function createIssue(
	db: Db,
	reporter: User,
	input: NewIssue,
): Promise<Issue> {
	const [created] = await db
		.insert(newIssues)
		.values(input)
		.returning({
			number: sql`"number"`.mapWith(issues.number),
			title: newIssues.title,
			description: newIssues.description,
			status: sql`"status"`.mapWith(issues.status),
			impact: newIssues.impact,
			createdAt: sql`"created_at"`.mapWith(issues.createdAt),
		});
	const { createdAt, ...issue } = created;
	return {
		...issue,
		// A new issue is always unprioritized, unestimated and unassigned.
		priority: null,
		effort: null,
		reporter,
		assignee: null,
		created_at: createdAt.toISOString(),
	};
}

const COLUMNS = {
	effort: "effort",
	priority: "priority",
	assignee: "assigneeId",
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
		const changed = await db
			.update(issues)
			.set({ [COLUMNS[field]]: value })
			.where(eq(issues.number, Number(number)))
			.returning({ number: issues.number });
		if (changed.length === 0) throw notFound(`no issue #${number}`);
		const [issue] = await select(db, eq(issues.number, changed[0].number));
		return issue;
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

const list = (found: Issue[], emptyMessage: string): IssueList => ({
	issues: found,
	empty_message: found.length === 0 ? emptyMessage : null,
});

const unfinished = ne(issues.status, "done");
const oldestFirst = [asc(issues.createdAt), asc(issues.number)];

/** Unfinished issues assigned to the user, in priority order, unprioritized last. */
export const assignedTo = async (db: Db, user: User) =>
	list(
		await select(
			db,
			and(eq(issues.assigneeId, user.id), unfinished),
			sql`${issues.priority} ASC NULLS LAST`,
			...oldestFirst,
		),
		"No issues assigned to you",
	);

/** Every issue the user reported, at any status, newest first. */
export const reportedBy = async (db: Db, user: User) =>
	list(
		await select(
			db,
			eq(issues.reporterId, user.id),
			desc(issues.createdAt),
			desc(issues.number),
		),
		"You haven't reported any issues",
	);

/** Every unfinished issue: unprioritized first, oldest first, then by priority. */
export const backlog = async (db: Db) =>
	list(
		await select(
			db,
			unfinished,
			sql`${issues.priority} ASC NULLS FIRST`,
			...oldestFirst,
		),
		"No open issues",
	);
