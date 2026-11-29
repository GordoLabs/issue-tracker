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

/** Calls the API as whoever is signed in and rejects with the API's own message. */
async function call<T>(
	path: string,
	method = "GET",
	body?: unknown,
): Promise<T> {
	const response = await fetch(path, {
		method,
		headers: body === undefined ? {} : { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const data = await response.json();
	if (!response.ok) {
		throw new Error(
			// Ours nest the message under `error`; core/auth's do not.
			(data as SchemaError).error?.message ??
				(data as { message?: string }).message ??
				response.statusText,
		);
	}
	return data as T;
}

// Sign-in is core/auth's (its contract is builtin.openapi.yaml there).

/** The signed-in user, or `null`. */
export const currentUser = async (): Promise<User | null> =>
	(await call<{ user: User } | null>("/api/auth/get-session"))?.user ?? null;

export const signIn = async (email: string, password: string) =>
	(
		await call<{ user: User }>("/api/auth/sign-in/email", "POST", {
			email,
			password,
		})
	).user;

export const signOut = () => call<unknown>("/api/auth/sign-out", "POST", {});

export const listUsers = async () =>
	(await call<SchemaUserList>("/api/users")).users;

export const listIssues = (view: View) => call<IssueList>(LISTS[view]);

export const createIssue = (issue: SchemaNewIssue) =>
	call<Issue>("/api/issues", "POST", issue);

export const setField = (number: number, field: Field, value: string) =>
	call<Issue>(`/api/issues/${number}/${field}`, "PUT", { [field]: value });
