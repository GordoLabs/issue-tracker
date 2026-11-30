import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { serve } from "@hono/node-server";
import { createBuiltinAuthenticator } from "@vias/auth";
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
	/**
	 * A client signed in as the user, or as nobody. Every reply is checked
	 * against the contract, unless `checkContract` is false: then the caller
	 * checks the replies itself, as the performance test does once its clock
	 * has stopped.
	 */
	as(user: User | null, options?: { checkContract?: boolean }): Client;
	/** A client sending this `Cookie` header, whatever it holds. */
	withCookie(cookie: string, options?: { checkContract?: boolean }): Client;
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

/** A port nothing is listening on, for a server that must know its URL first. */
const freePort = () =>
	new Promise<number>((resolve, reject) => {
		const probe = createServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const { port } = probe.address() as AddressInfo;
			probe.close(() => resolve(port));
		});
	});

/**
 * Starts the API the way production does, `node src/server.ts` with its
 * environment, in a process of its own, and resolves once it logs that it is
 * listening.
 */
async function startApiProcess(
	env: Record<string, string>,
): Promise<{ stop: () => Promise<void> }> {
	const child: ChildProcess = spawn(
		process.execPath,
		[new URL("../src/server.ts", import.meta.url).pathname],
		{
			env: { PATH: process.env.PATH ?? "", PG_POOL_MAX: "20", ...env },
			stdio: ["ignore", "pipe", "inherit"],
		},
	);
	await new Promise<void>((resolve, reject) => {
		let buffered = "";
		const onData = (chunk: Buffer) => {
			buffered += chunk.toString();
			for (const line of buffered.split("\n")) {
				if (!line.startsWith("{")) continue;
				try {
					const entry = JSON.parse(line);
					if (entry.message === "listening") {
						child.stdout?.off("data", onData);
						child.stdout?.resume();
						resolve();
					}
				} catch {
					// A partial line: wait for the rest.
				}
			}
		};
		child.stdout?.on("data", onData);
		child.once("exit", (code) =>
			reject(
				new Error(`the API process exited with code ${code} before listening`),
			),
		);
	});
	return {
		stop: () =>
			new Promise((done) => {
				if (child.exitCode !== null) return done();
				child.once("exit", () => done());
				child.kill("SIGTERM");
			}),
	};
}

/**
 * `log` defaults to silence; pass the app's own to test what it emits.
 *
 * `api: "process"` runs the API in a process of its own, as in production,
 * instead of in the test's process. The performance test uses it, so the
 * load it generates does not compete with the API for one thread. The API
 * then logs to its own stdout, and `log` does not apply.
 */
export async function startHarness(
	options: { log?: Log; api?: "in-process" | "process" } = {},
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

	// The URL comes first: sign-in is bound to the address the app is reached
	// at. In-process, the server listens before the app exists; in its own
	// process, the API is told the port it will listen on.
	let closeHttp = async () => {};
	let app: ReturnType<typeof createApp> | undefined;
	let url: string;
	let apiPort = 0;
	if (options.api === "process") {
		apiPort = await freePort();
		url = `http://127.0.0.1:${apiPort}`;
	} else {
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
		url = `http://127.0.0.1:${address.port}`;
	}

	const appDatabaseUrl = withDatabase(ADMIN_URL, database, TEST_ROLE);
	const pool = new pg.Pool({ connectionString: appDatabaseUrl, max: 20 });
	// Sign-in's own connections act as the role a deployment gives it.
	const authDatabaseUrl = new URL(withDatabase(ADMIN_URL, database));
	authDatabaseUrl.searchParams.set("options", "-c role=issue_tracker_auth");
	const authPool = new pg.Pool({
		connectionString: authDatabaseUrl.toString(),
		max: 20,
	});
	// With the session cache on, as src/server.ts runs it.
	const auth = createBuiltinAuthenticator({
		pool: authPool,
		secret: AUTH_SECRET,
		baseUrl: url,
		sessionCacheSeconds: 60,
	});
	await seedDevUsers(auth, DEV_PASSWORD);
	if (options.api === "process") {
		const api = await startApiProcess({
			DATABASE_URL: appDatabaseUrl,
			AUTH_DATABASE_URL: authDatabaseUrl.toString(),
			AUTH_SECRET,
			PUBLIC_URL: url,
			PORT: String(apiPort),
		});
		closeHttp = api.stop;
	} else {
		app = createApp({
			pool,
			auth,
			origin: url,
			log: options.log ?? (() => {}),
		});
	}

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

	const withCookie: Harness["withCookie"] = (
		cookie,
		{ checkContract = true } = {},
	) => {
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
			if (checkContract) {
				assertInContract(method, path, reply.status, reply.body);
			}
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
	const as: Harness["as"] = (user, clientOptions) =>
		withCookie(user ? cookieOf(user) : "", clientOptions);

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
