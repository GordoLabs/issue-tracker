import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createBuiltinAuthenticator } from "@fias/auth";
import { serve } from "@hono/node-server";
import pg from "pg";
import { DEV_USERS, seedDevUsers } from "../deploy/dev-seed/users.ts";
import { createApp } from "../src/app.ts";
import type { Log } from "../src/internal/telemetry.ts";
import { assertInContract } from "./contract.ts";

/** A superuser connection, used to create a throwaway database per test file. */
const ADMIN_URL =
	process.env.TEST_DATABASE_URL ??
	"postgres://postgres@127.0.0.1:54329/postgres";

/** Core's migrations and the app's own run as one stream, in timestamp order. */
const MIGRATION_DIRECTORIES = [
	new URL("../.platform/migrations/", import.meta.url),
	new URL("../migrations/", import.meta.url),
];
const TEST_ROLE = "issue_tracker_test";
/** The password of every development user, in the tests. */
export const DEV_PASSWORD = "a test password";
const AUTH_SECRET = "test-only-secret-".padEnd(40, "x");

export interface User {
	id: string;
	name: string;
}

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

// biome-ignore lint/suspicious/noExplicitAny: tests read whichever shape they expect
export type Reply = { status: number; body: any };

export interface Client {
	get(path: string): Promise<Reply>;
	post(path: string, body: unknown): Promise<Reply>;
	put(path: string, body: unknown): Promise<Reply>;
}

export interface Harness {
	url: string;
	/** The four development users, one per persona. */
	reporter: User;
	triager: User;
	productManager: User;
	assignee: User;
	/** A client signed in as the user, or as nobody. Every reply is checked against the contract. */
	as(user: User | null): Client;
	/** A client sending this `Cookie` header, whatever it holds. */
	withCookie(cookie: string): Client;
	/** The `Cookie` header of the user's session, for requests made by hand. */
	cookieOf(user: User): string;
	/** Signs in and returns the reply and the `Cookie` header of the new session. */
	signIn(
		email: string,
		password: string,
	): Promise<{ status: number; cookie: string }>;
	/** Ends the session the `Cookie` header carries. */
	signOut(cookie: string): Promise<void>;
	/** Runs SQL as the API's database role: no ownership, row-level security applies. */
	asAppRole<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T>;
	/** Runs SQL as the superuser, to arrange data a test needs in bulk. */
	admin: pg.Client;
	/** Deletes every issue and restarts numbering at 1. */
	reset(): Promise<void>;
	close(): Promise<void>;
}

const withDatabase = (url: string, database: string, user?: string) => {
	const next = new URL(url);
	next.pathname = `/${database}`;
	if (user) {
		next.username = user;
		next.password = user;
	}
	return next.toString();
};

/** The `-- migrate:up` half of a dbmate migration file. */
const upSection = (sql: string) =>
	sql.split("-- migrate:down")[0].replace("-- migrate:up", "");

/** `log` defaults to silence; pass the app's own to test what it emits. */
export async function startHarness(
	options: { log?: Log } = {},
): Promise<Harness> {
	const server = new pg.Client({ connectionString: ADMIN_URL });
	try {
		await server.connect();
	} catch (error) {
		throw new Error(
			`Postgres is not reachable at ${ADMIN_URL.replace(/:[^:@/]*@/, ":***@")}. Start it with \`pnpm db:up\`, or set TEST_DATABASE_URL to a superuser connection.`,
			{ cause: error },
		);
	}

	const database = `issue_tracker_test_${randomBytes(6).toString("hex")}`;
	await server.query(`CREATE DATABASE ${database}`);
	const admin = new pg.Client({
		connectionString: withDatabase(ADMIN_URL, database),
	});
	await admin.connect();

	// Roles are shared by the whole server, so test files starting together
	// must not create them at the same moment.
	await server.query("SELECT pg_advisory_lock(20261129)");
	try {
		const migrations = MIGRATION_DIRECTORIES.flatMap((directory) =>
			readdirSync(directory)
				.filter((file) => file.endsWith(".sql"))
				.map((file) => ({ file, url: new URL(file, directory) })),
		).sort((a, b) => a.file.localeCompare(b.file));
		for (const { url } of migrations) {
			await admin.query(upSection(readFileSync(url, "utf8")));
		}
		// The tests log in as a member of the API's role, so they get exactly
		// its privileges and policies without touching its password.
		await admin.query(`
			DO $$
			BEGIN
				IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${TEST_ROLE}') THEN
					CREATE ROLE ${TEST_ROLE} LOGIN PASSWORD '${TEST_ROLE}' IN ROLE issue_tracker_app;
				END IF;
			END
			$$`);
	} finally {
		await server.query("SELECT pg_advisory_unlock(20261129)");
	}

	// Listen first: sign-in is bound to the address the app is reached at.
	let closeHttp = async () => {};
	let app: ReturnType<typeof createApp> | undefined;
	const address = await new Promise<AddressInfo>((resolve) => {
		const listening = serve(
			{
				fetch: (request) =>
					app?.fetch(request) ?? new Response(null, { status: 503 }),
				port: 0,
				hostname: "127.0.0.1",
			},
			resolve,
		);
		closeHttp = () => new Promise((done) => listening.close(() => done()));
	});
	const url = `http://127.0.0.1:${address.port}`;

	const pool = new pg.Pool({
		connectionString: withDatabase(ADMIN_URL, database, TEST_ROLE),
		max: 20,
	});
	// Sign-in's own connections act as the role a deployment gives it.
	const authPool = new pg.Pool({
		connectionString: withDatabase(ADMIN_URL, database),
		options: "-c role=issue_tracker_auth",
		max: 20,
	});
	const auth = createBuiltinAuthenticator({
		pool: authPool,
		secret: AUTH_SECRET,
		baseUrl: url,
	});
	await seedDevUsers(auth, DEV_PASSWORD);
	app = createApp({ pool, auth, origin: url, log: options.log ?? (() => {}) });

	const authCall = (path: string, cookie: string, body: unknown = {}) =>
		fetch(`${url}${auth.basePath}${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: url,
				...(cookie ? { cookie } : {}),
			},
			body: JSON.stringify(body),
		});
	const signIn = async (email: string, password: string) => {
		const response = await authCall("/sign-in/email", "", { email, password });
		await response.arrayBuffer();
		const cookie = response.headers
			.getSetCookie()
			.map((set) => set.split(";")[0])
			.join("; ");
		return { status: response.status, cookie };
	};

	const withCookie = (cookie: string): Client => {
		const call = async (method: string, path: string, body?: unknown) => {
			const response = await fetch(url + path, {
				method,
				headers: {
					...(cookie ? { cookie } : {}),
					...(body === undefined ? {} : { "content-type": "application/json" }),
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			});
			const reply = { status: response.status, body: await response.json() };
			assertInContract(method, path, reply.status, reply.body);
			return reply;
		};
		return {
			get: (path) => call("GET", path),
			post: (path, body) => call("POST", path, body),
			put: (path, body) => call("PUT", path, body),
		};
	};

	// One session per development user, signed in once.
	const { rows } = await admin.query<User & { email: string }>(
		"SELECT id, name, email FROM auth.users",
	);
	const cookies = new Map<string, string>();
	const seeded = async (index: number): Promise<User> => {
		const { email } = DEV_USERS[index];
		const row = rows.find((candidate) => candidate.email === email);
		if (!row) throw new Error(`development user ${email} is missing`);
		const { status, cookie } = await signIn(email, DEV_PASSWORD);
		if (status !== 200) throw new Error(`${email} could not sign in`);
		cookies.set(row.id, cookie);
		return { id: row.id, name: row.name };
	};
	const cookieOf = (user: User) => cookies.get(user.id) ?? "";
	const as = (user: User | null) => withCookie(user ? cookieOf(user) : "");

	return {
		url,
		reporter: await seeded(0),
		triager: await seeded(1),
		productManager: await seeded(2),
		assignee: await seeded(3),
		as,
		withCookie,
		cookieOf,
		signIn,
		async signOut(cookie) {
			await (await authCall("/sign-out", cookie)).arrayBuffer();
		},
		admin,
		async asAppRole(work) {
			const client = await pool.connect();
			try {
				return await work(client);
			} finally {
				client.release();
			}
		},
		async reset() {
			await admin.query(
				"TRUNCATE issue_tracker.issues; UPDATE issue_tracker.issue_counter SET last_number = 0",
			);
		},
		async close() {
			await closeHttp();
			await pool.end();
			await authPool.end();
			await admin.end();
			await server.query(`DROP DATABASE ${database} WITH (FORCE)`);
			await server.end();
		},
	};
}

export const numbers = (list: IssueList) =>
	list.issues.map((issue) => issue.number);
