import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import {
	context,
	propagation,
	SpanKind,
	SpanStatusCode,
	trace,
} from "@opentelemetry/api";
import { type Context, Hono } from "hono";
import { routePath } from "hono/route";
import type { Pool } from "pg";
import type { SchemaHealth, SchemaUserList } from "../contracts/openapi.gen.ts";
import { asUser, connect, type Db, type User } from "./internal/db.ts";
import { ApiError, noUser } from "./internal/errors.ts";
import {
	assignedTo,
	backlog,
	createIssue,
	listUsers,
	reportedBy,
	setField,
} from "./internal/issues.ts";
import {
	issuesCreated,
	jsonLog,
	type Log,
	requestDuration,
	tracer,
} from "./internal/telemetry.ts";
import {
	asObject,
	type Body,
	EFFORTS,
	isUuid,
	newIssue,
	oneOf,
	PRIORITIES,
	STATUSES,
} from "./internal/validation.ts";

const MAX_BODY_BYTES = 1_000_000;
const WEB_DIST = fileURLToPath(new URL("../web/dist", import.meta.url));

type Env = { Variables: { errorCode?: string } };

export interface AppOptions {
	pool: Pool;
	log?: Log;
}

async function readJson(c: Context): Promise<Body> {
	const text = await c.req.text();
	if (Buffer.byteLength(text) > MAX_BODY_BYTES) {
		throw new ApiError(400, "bad_request", "the body is too large");
	}
	try {
		return asObject(JSON.parse(text));
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw new ApiError(400, "bad_request", "the body must be valid JSON");
	}
}

/** The Hono app: the API under `/api`, the built screen everywhere else. */
export function createApp({ pool, log = jsonLog }: AppOptions) {
	const database = connect(pool);
	const duration = requestDuration();
	const created = issuesCreated();
	const app = new Hono<Env>();

	/** `/api/issues/:number/status` as the contract writes it, or a fixed label. */
	const routeOf = (c: Context) => {
		const path = routePath(c);
		if (path === "/*") return c.res.status === 404 ? "unmatched" : "static";
		return path.endsWith("*") ? "unmatched" : path.replace(/:(\w+)/g, "{$1}");
	};

	// One span, one duration measurement and one log line per request.
	app.use(async (c, next) => {
		const started = performance.now();
		const method = c.req.method;
		const parent = propagation.extract(
			context.active(),
			Object.fromEntries(c.req.raw.headers),
		);
		const span = tracer().startSpan(
			method,
			{
				kind: SpanKind.SERVER,
				attributes: { "http.request.method": method, "url.path": c.req.path },
			},
			parent,
		);
		await context.with(trace.setSpan(parent, span), async () => {
			await next();
			const route = routeOf(c);
			const status = c.res.status;
			const errorCode = c.get("errorCode");
			const seconds = (performance.now() - started) / 1000;
			span.updateName(`${method} ${route}`);
			span.setAttribute("http.route", route);
			span.setAttribute("http.response.status_code", status);
			if (errorCode) span.setAttribute("error.type", errorCode);
			if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
			duration.record(seconds, {
				"http.request.method": method,
				"http.route": route,
				"http.response.status_code": status,
			});
			log({
				level: status >= 500 ? "error" : "info",
				message: "request",
				method,
				route,
				status,
				duration_ms: Math.round(seconds * 1000),
				...(errorCode ? { error: errorCode } : {}),
			});
		});
		span.end();
	});

	app.onError((thrown, c) => {
		const error =
			thrown instanceof ApiError
				? thrown
				: new ApiError(500, "internal", "something went wrong");
		if (!(thrown instanceof ApiError)) {
			trace.getActiveSpan()?.recordException(thrown);
			log({ level: "error", message: String(thrown) });
		}
		c.set("errorCode", error.code);
		c.header("cache-control", "no-store");
		return c.json(error.body(), error.status);
	});

	app.get("/healthz", async (c) => {
		try {
			await pool.query("SELECT 1");
		} catch {
			throw new ApiError(503, "unavailable", "the database is unreachable");
		}
		return c.json({ status: "ok" } satisfies SchemaHealth);
	});

	const api = new Hono<Env>();
	api.use(async (c, next) => {
		await next();
		c.header("cache-control", "no-store");
	});

	api.get("/users", async (c) =>
		c.json({ users: await listUsers(database) } satisfies SchemaUserList),
	);

	/**
	 * Runs `work` as the current user. It rejects a caller with no plausible
	 * identity, then reads the whole body, and only then takes a connection: a
	 * slow or absent body must never hold a transaction open.
	 */
	async function withUser<T>(
		c: Context,
		work: (db: Db, user: User, body: Body) => Promise<T>,
	): Promise<T> {
		const userId = c.req.header("x-user-id");
		if (!isUuid(userId)) throw noUser();
		const body = c.req.method === "GET" ? {} : await readJson(c);
		return asUser(database, userId, (db, user) => work(db, user, body));
	}

	api.post("/issues", async (c) => {
		const issue = await withUser(c, (db, user, body) =>
			createIssue(db, user, newIssue(body)),
		);
		created.add(1, { impact: issue.impact ?? "not_set" });
		return c.json(issue, 201);
	});
	api.get("/issues/backlog", async (c) =>
		c.json(await withUser(c, (db) => backlog(db))),
	);
	api.get("/issues/assigned-to-me", async (c) =>
		c.json(await withUser(c, assignedTo)),
	);
	api.get("/issues/reported-by-me", async (c) =>
		c.json(await withUser(c, reportedBy)),
	);

	const number = (c: Context) => c.req.param("number") ?? "";
	api.put("/issues/:number/effort", async (c) =>
		c.json(
			await withUser(c, (db, _user, body) =>
				setField(db, number(c), "effort", oneOf(body, "effort", EFFORTS)),
			),
		),
	);
	api.put("/issues/:number/priority", async (c) =>
		c.json(
			await withUser(c, (db, _user, body) =>
				setField(
					db,
					number(c),
					"priority",
					oneOf(body, "priority", PRIORITIES),
				),
			),
		),
	);
	api.put("/issues/:number/assignee", async (c) =>
		c.json(
			await withUser(c, (db, _user, body) =>
				setField(db, number(c), "assignee", String(body.assignee)),
			),
		),
	);
	api.put("/issues/:number/status", async (c) =>
		c.json(
			await withUser(c, (db, _user, body) =>
				setField(db, number(c), "status", oneOf(body, "status", STATUSES)),
			),
		),
	);

	const unknownRoute = (c: Context) => {
		throw new ApiError(
			404,
			"not_found",
			`no route for ${c.req.method} ${c.req.path}`,
		);
	};
	api.all("*", unknownRoute);
	app.route("/api", api);

	// The screen: whatever `pnpm build:web` put in web/dist.
	if (existsSync(WEB_DIST)) app.get("/*", serveStatic({ root: WEB_DIST }));
	app.notFound(unknownRoute);

	return app;
}
