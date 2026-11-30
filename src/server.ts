import { serve } from "@hono/node-server";
import { createBuiltinAuthenticator } from "@vias/auth";
import pg from "pg";
import { createApp } from "./app.ts";
import { jsonLog, startTelemetryFromEnv } from "./internal/telemetry.ts";

function required(name: string): string {
	const value = process.env[name];
	if (!value) {
		console.error(`${name} is required`);
		process.exit(1);
	}
	return value;
}

const databaseUrl = required("DATABASE_URL");
// Sign-in has its own connections, as a role that may read and write the
// auth schema. The API's own role cannot.
const authDatabaseUrl = required("AUTH_DATABASE_URL");
const authSecret = required("AUTH_SECRET");
/** The address people open the app at. Session cookies are bound to it. */
const publicUrl = required("PUBLIC_URL");

const stopTelemetry = startTelemetryFromEnv();
const pool = new pg.Pool({
	connectionString: databaseUrl,
	max: Number(process.env.PG_POOL_MAX ?? 20),
});
const authPool = new pg.Pool({
	connectionString: authDatabaseUrl,
	max: Number(process.env.AUTH_PG_POOL_MAX ?? 10),
});
const auth = createBuiltinAuthenticator({
	pool: authPool,
	secret: authSecret,
	baseUrl: publicUrl,
	// Remembers a checked session for this long, so most requests skip the
	// two queries a session check costs. A session ended outside sign-out,
	// or on another instance, stays good until then (platform ADR-0006).
	sessionCacheSeconds: Number(process.env.AUTH_SESSION_CACHE_SECONDS ?? 60),
});
const app = createApp({ pool, auth, origin: publicUrl });
const server = serve(
	{ fetch: app.fetch, port: Number(process.env.PORT ?? 8080) },
	({ port }) => jsonLog({ level: "info", message: "listening", port }),
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.once(signal, () => {
		jsonLog({ level: "info", message: "shutting down", signal });
		server.close(async () => {
			await pool.end();
			await authPool.end();
			await stopTelemetry();
			process.exit(0);
		});
	});
}
