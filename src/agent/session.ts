// The session an agent acts with: the one a person started with
// `issues login`. It is the same session the screen uses (core/auth), kept
// in a file only that person can read. The password is never kept.
import {
	chmodSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type Arguments, type Operation, toRequest } from "./operations.ts";

/** Where core/auth's built-in authenticator serves sign-in. */
const AUTH_PATH = "/api/auth";

export interface Session {
	/** The address of the issue tracker, such as `https://issues.example.com`. */
	url: string;
	/** The `Cookie` header that carries the session. */
	cookie: string;
	user: { id: string; name: string; email: string };
}

export interface Reply {
	status: number;
	// biome-ignore lint/suspicious/noExplicitAny: whatever JSON the API answered
	body: any;
}

/** The API could not be reached at all. */
export class Unreachable extends Error {}

export function sessionFile(): string {
	if (process.env.ISSUES_SESSION_FILE) return process.env.ISSUES_SESSION_FILE;
	const config = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
	return join(config, "issue-tracker", "session.json");
}

export function loadSession(): Session | null {
	try {
		const session = JSON.parse(readFileSync(sessionFile(), "utf8"));
		return typeof session?.url === "string" &&
			typeof session?.cookie === "string"
			? session
			: null;
	} catch {
		return null;
	}
}

function saveSession(session: Session): void {
	const file = sessionFile();
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	writeFileSync(file, `${JSON.stringify(session, null, "\t")}\n`, {
		mode: 0o600,
	});
	// `mode` applies only when the file is created.
	chmodSync(file, 0o600);
}

async function send(
	url: string,
	path: string,
	init: RequestInit,
): Promise<Response> {
	try {
		return await fetch(new URL(path, url), init);
	} catch (error) {
		throw new Unreachable(`The issue tracker at ${url} could not be reached.`, {
			cause: error,
		});
	}
}

const json = async (response: Response) => {
	const text = await response.text();
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
};

/**
 * Signs in and saves the session. Returns `null` when the email or the
 * password is wrong; core/auth never says which.
 */
export async function signIn(
	url: string,
	email: string,
	password: string,
): Promise<Session | null> {
	const origin = new URL(url).origin;
	const response = await send(origin, `${AUTH_PATH}/sign-in/email`, {
		method: "POST",
		// Sign-in refuses a request that does not name the app's own origin.
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ email, password }),
	});
	const body = await json(response);
	if (!response.ok) return null;
	const cookie = response.headers
		.getSetCookie()
		.map((set) => set.split(";")[0])
		.join("; ");
	if (!cookie || !body?.user) return null;
	const session: Session = {
		url: origin,
		cookie,
		user: { id: body.user.id, name: body.user.name, email: body.user.email },
	};
	saveSession(session);
	return session;
}

/** Ends the session at the API, then forgets it here. */
export async function signOut(): Promise<void> {
	const session = loadSession();
	try {
		if (session) {
			const response = await send(session.url, `${AUTH_PATH}/sign-out`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: session.url,
					cookie: session.cookie,
				},
				body: "{}",
			});
			await response.arrayBuffer();
		}
	} finally {
		rmSync(sessionFile(), { force: true });
	}
}

/** The user the saved session still belongs to, or `null` once it has ended. */
export async function currentUser(
	session: Session,
): Promise<Session["user"] | null> {
	const response = await send(session.url, `${AUTH_PATH}/get-session`, {
		headers: { cookie: session.cookie },
	});
	const body = await json(response);
	return body?.user
		? { id: body.user.id, name: body.user.name, email: body.user.email }
		: null;
}

/** What the API answers when nobody is signed in. */
export const NOT_SIGNED_IN: Reply = {
	status: 401,
	body: {
		error: {
			code: "unauthenticated",
			message:
				"Nobody is signed in. Ask the person to run `issues login` in a terminal, then try again.",
		},
	},
};

/** Calls one operation as the signed-in user. */
export async function call(
	session: Session | null,
	operation: Operation,
	args: Arguments,
): Promise<Reply> {
	const request = toRequest(operation, args);
	if (!session) return NOT_SIGNED_IN;
	const response = await send(session.url, request.path, {
		method: request.method,
		headers: {
			cookie: session.cookie,
			...(request.body ? { "content-type": "application/json" } : {}),
		},
		body: request.body ? JSON.stringify(request.body) : undefined,
	});
	const body = await json(response);
	// The API's own message says nobody is signed in; an agent also needs to
	// know what the person must do about it.
	if (response.status === 401) return NOT_SIGNED_IN;
	return { status: response.status, body };
}
