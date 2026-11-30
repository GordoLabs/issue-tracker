import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import pg from "pg";
import { createApp } from "../src/app.ts";
import type { Log } from "../src/internal/telemetry.ts";
import { assertInContract } from "./contract.ts";

/** A superuser connection, used to create a throwaway database per test file. */
const ADMIN_URL =
	process.env.TEST_DATABASE_URL ??
	"postgres://postgres@127.0.0.1:54329/postgres";

const MIGRATIONS = new URL("../migrations/", import.meta.url);
const DEV_USERS = new URL("../deploy/dev-seed/users.sql", import.meta.url);
const TEST_ROLE = "issue_tracker_test";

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
	 * A client acting as the user, or as nobody. Every reply is checked against
	 * the contract, unless `checkContract` is false: then the caller checks the
	 * replies itself, as the performance test does once its clock has stopped.
	 */
	as(user: User | null, options?: { checkContract?: boolean }): Client;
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

/**
 * Starts the API the way production does, `node src/server.ts`, in a process
 * of its own, and resolves with its URL once it logs that it is listening.
 */
async function startApiProcess(
	databaseUrl: string,
): Promise<{ url: string; stop: () => Promise<void> }> {
	const child: ChildProcess = spawn(
		process.execPath,
		[new URL("../src/server.ts", import.meta.url).pathname],
		{
			env: {
				PATH: process.env.PATH,
				DATABASE_URL: databaseUrl,
				PORT: "0",
				PG_POOL_MAX: "20",
			},
			stdio: ["ignore", "pipe", "inherit"],
		},
	);
	const port = await new Promise<number>((resolve, reject) => {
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
						resolve(entry.port);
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
		url: `http://127.0.0.1:${port}`,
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
		for (const file of readdirSync(MIGRATIONS).sort()) {
			if (!file.endsWith(".sql")) continue;
			await admin.query(
				upSection(readFileSync(new URL(file, MIGRATIONS), "utf8")),
			);
		}
		await admin.query(readFileSync(DEV_USERS, "utf8"));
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

	let closeHttp = async () => {};
	const pool = new pg.Pool({
		connectionString: withDatabase(ADMIN_URL, database, TEST_ROLE),
		max: 20,
	});
	let url: string;
	if (options.api === "process") {
		const api = await startApiProcess(
			withDatabase(ADMIN_URL, database, TEST_ROLE),
		);
		url = api.url;
		closeHttp = api.stop;
	} else {
		const app = createApp({ pool, log: options.log ?? (() => {}) });
		const address = await new Promise<AddressInfo>((resolve) => {
			const listening = serve(
				{ fetch: app.fetch, port: 0, hostname: "127.0.0.1" },
				resolve,
			);
			closeHttp = () => new Promise((done) => listening.close(() => done()));
		});
		url = `http://127.0.0.1:${address.port}`;
	}

	const as: Harness["as"] = (user, { checkContract = true } = {}) => {
		const call = async (method: string, path: string, body?: unknown) => {
			const response = await fetch(url + path, {
				method,
				headers: {
					...(user ? { "x-user-id": user.id } : {}),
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

	const { users } = (await as(null).get("/api/users")).body as {
		users: User[];
	};
	const seeded = (suffix: string) => {
		const user = users.find((candidate) => candidate.id.endsWith(suffix));
		if (!user) throw new Error(`seeded user ...${suffix} is missing`);
		return user;
	};

	return {
		url,
		reporter: seeded("01"),
		triager: seeded("02"),
		productManager: seeded("03"),
		assignee: seeded("04"),
		as,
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
			await admin.end();
			await server.query(`DROP DATABASE ${database} WITH (FORCE)`);
			await server.end();
		},
	};
}

export const numbers = (list: IssueList) =>
	list.issues.map((issue) => issue.number);
