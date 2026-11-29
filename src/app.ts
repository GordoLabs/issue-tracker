import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
	context,
	propagation,
	SpanKind,
	SpanStatusCode,
	trace,
} from "@opentelemetry/api";
import type { Pool } from "pg";
import { asUser, type Db, noUser, type User } from "./internal/db.ts";
import { ApiError } from "./internal/errors.ts";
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

interface Reply {
	status: number;
	body: unknown;
}

interface Request {
	params: Record<string, string>;
	/** The parsed JSON body; empty for a GET. */
	body: Body;
}

type Handler = (db: Db, user: User, request: Request) => Promise<Reply>;

const ok = (body: unknown): Reply => ({ status: 200, body });

async function readJson(req: IncomingMessage): Promise<Body> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) {
			throw new ApiError(400, "bad_request", "the body is too large");
		}
		chunks.push(chunk);
	}
	try {
		return asObject(JSON.parse(Buffer.concat(chunks).toString("utf8")));
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw new ApiError(400, "bad_request", "the body must be valid JSON");
	}
}

const STATIC_FILES: Record<string, [file: string, type: string]> = {
	"/": ["index.html", "text/html; charset=utf-8"],
	"/app.js": ["app.js", "text/javascript; charset=utf-8"],
	"/view.js": ["view.js", "text/javascript; charset=utf-8"],
	"/style.css": ["style.css", "text/css; charset=utf-8"],
};

export interface AppOptions {
	pool: Pool;
	log?: Log;
}

/** The request listener: the API under `/api`, the screen at `/`. */
export function createApp({ pool, log = jsonLog }: AppOptions) {
	const duration = requestDuration();
	const created = issuesCreated();

	/** Routes that act as the current user, each in one transaction. */
	const routes: [method: string, pattern: string, handler: Handler][] = [
		[
			"POST",
			"/api/issues",
			async (db, _user, request) => {
				const issue = await createIssue(db, newIssue(request.body));
				created.add(1, { impact: issue.impact ?? "not_set" });
				return { status: 201, body: issue };
			},
		],
		["GET", "/api/issues/backlog", async (db) => ok(await backlog(db))],
		[
			"GET",
			"/api/issues/assigned-to-me",
			async (db, user) => ok(await assignedTo(db, user)),
		],
		[
			"GET",
			"/api/issues/reported-by-me",
			async (db, user) => ok(await reportedBy(db, user)),
		],
		[
			"PUT",
			"/api/issues/{number}/effort",
			async (db, _user, { params, body }) => {
				const effort = oneOf(body, "effort", EFFORTS);
				return ok(await setField(db, params.number, "effort", effort));
			},
		],
		[
			"PUT",
			"/api/issues/{number}/priority",
			async (db, _user, { params, body }) => {
				const priority = oneOf(body, "priority", PRIORITIES);
				return ok(await setField(db, params.number, "priority", priority));
			},
		],
		[
			"PUT",
			"/api/issues/{number}/assignee",
			async (db, _user, { params, body }) => {
				const assignee = body.assignee;
				return ok(
					await setField(db, params.number, "assignee", String(assignee)),
				);
			},
		],
		[
			"PUT",
			"/api/issues/{number}/status",
			async (db, _user, { params, body }) => {
				const status = oneOf(body, "status", STATUSES);
				return ok(await setField(db, params.number, "status", status));
			},
		],
	];

	const compiled = routes.map(([method, pattern, handler]) => ({
		method,
		pattern,
		handler,
		regex: new RegExp(`^${pattern.replace(/\{(\w+)\}/g, "(?<$1>[^/]+)")}$`),
	}));

	const webDir = new URL("../web/", import.meta.url);
	const staticFiles = new Map(
		Object.entries(STATIC_FILES).map(([path, [file, type]]) => [
			path,
			{ type, content: readFileSync(new URL(file, webDir)) },
		]),
	);

	async function respond(
		req: IncomingMessage,
		path: string,
	): Promise<Reply | { type: string; content: Buffer }> {
		const method = req.method ?? "GET";
		if (method === "GET" && path === "/healthz") {
			try {
				await pool.query("SELECT 1");
			} catch {
				throw new ApiError(503, "unavailable", "the database is unreachable");
			}
			return ok({ status: "ok" });
		}
		if (method === "GET" && path === "/api/users") {
			return ok({ users: await listUsers(pool) });
		}
		const file = method === "GET" ? staticFiles.get(path) : undefined;
		if (file) return file;

		for (const route of compiled) {
			if (route.method !== method) continue;
			const match = route.regex.exec(path);
			if (!match) continue;
			// Reject a caller with no plausible identity, then read the whole
			// body, and only then take a connection: a slow or absent body must
			// never hold a transaction open.
			const userId = req.headers["x-user-id"];
			if (!isUuid(userId)) throw noUser();
			const request: Request = {
				params: match.groups ?? {},
				body: method === "GET" ? {} : await readJson(req),
			};
			return asUser(pool, userId, (db, user) =>
				route.handler(db, user, request),
			);
		}
		throw new ApiError(404, "not_found", `no route for ${method} ${path}`);
	}

	const routeOf = (method: string, path: string) =>
		path === "/healthz" || path === "/api/users" || staticFiles.has(path)
			? path
			: (compiled.find((r) => r.method === method && r.regex.test(path))
					?.pattern ?? "unmatched");

	/** Never rejects into Node: an unhandled rejection would end the process. */
	return function app(req: IncomingMessage, res: ServerResponse): void {
		handle(req, res).catch((error) => {
			log({ level: "error", message: `unhandled: ${String(error)}` });
			if (res.headersSent) res.destroy();
			else
				sendJson(
					res,
					500,
					new ApiError(500, "internal", "something went wrong").body(),
				);
		});
	};

	async function handle(
		req: IncomingMessage,
		res: ServerResponse,
	): Promise<void> {
		const started = performance.now();
		const method = req.method ?? "GET";
		// Not `new URL`: it throws on targets such as `//`, which are simply
		// paths no route matches.
		const path = (req.url ?? "/").split(/[?#]/, 1)[0];
		const route = routeOf(method, path);
		const parent = propagation.extract(context.active(), req.headers);
		const span = tracer().startSpan(
			`${method} ${route}`,
			{
				kind: SpanKind.SERVER,
				attributes: {
					"http.request.method": method,
					"http.route": route,
					"url.path": path,
				},
			},
			parent,
		);

		await context.with(trace.setSpan(parent, span), async () => {
			let status = 500;
			let errorCode: string | undefined;
			try {
				const reply = await respond(req, path);
				if ("content" in reply) {
					status = 200;
					res.writeHead(200, {
						"content-type": reply.type,
						"cache-control": "no-cache",
					});
					res.end(reply.content);
				} else {
					status = reply.status;
					sendJson(res, reply.status, reply.body);
				}
			} catch (thrown) {
				const error =
					thrown instanceof ApiError
						? thrown
						: new ApiError(500, "internal", "something went wrong");
				status = error.status;
				errorCode = error.code;
				if (!(thrown instanceof ApiError)) {
					span.recordException(thrown as Error);
					log({ level: "error", message: String(thrown), method, route });
				}
				sendJson(res, error.status, error.body());
			}

			const seconds = (performance.now() - started) / 1000;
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
	}
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
	});
	res.end(JSON.stringify(body));
}
