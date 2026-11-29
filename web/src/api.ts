import type {
	SchemaError,
	SchemaIssue,
	SchemaIssueList,
	SchemaNewIssue,
	SchemaUser,
	SchemaUserList,
} from "../../contracts/openapi.gen.ts";

export type User = SchemaUser;
export type Issue = SchemaIssue;
export type IssueList = SchemaIssueList;
export type View = "backlog" | "assigned" | "reported";
export type Field = "status" | "effort" | "priority" | "assignee";

const LISTS: Record<View, string> = {
	backlog: "/api/issues/backlog",
	assigned: "/api/issues/assigned-to-me",
	reported: "/api/issues/reported-by-me",
};

/** Calls the API as `userId` and rejects with the API's own message. */
async function call<T>(
	path: string,
	userId: string | null,
	method = "GET",
	body?: unknown,
): Promise<T> {
	const response = await fetch(path, {
		method,
		headers: {
			...(userId ? { "x-user-id": userId } : {}),
			...(body === undefined ? {} : { "content-type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const data = await response.json();
	if (!response.ok) {
		throw new Error(
			(data as SchemaError).error?.message ?? response.statusText,
		);
	}
	return data as T;
}

export const listUsers = async () =>
	(await call<SchemaUserList>("/api/users", null)).users;

export const listIssues = (view: View, userId: string) =>
	call<IssueList>(LISTS[view], userId);

export const createIssue = (userId: string, issue: SchemaNewIssue) =>
	call<Issue>("/api/issues", userId, "POST", issue);

export const setField = (
	userId: string,
	number: number,
	field: Field,
	value: string,
) =>
	call<Issue>(`/api/issues/${number}/${field}`, userId, "PUT", {
		[field]: value,
	});
