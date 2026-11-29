import { createServer } from "node:http";
import pg from "pg";
import { createApp } from "./app.ts";
import { jsonLog, startTelemetryFromEnv } from "./internal/telemetry.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
	console.error("DATABASE_URL is required");
	process.exit(1);
}

const stopTelemetry = startTelemetryFromEnv();
const pool = new pg.Pool({
	connectionString: databaseUrl,
	max: Number(process.env.PG_POOL_MAX ?? 20),
});
const server = createServer(createApp({ pool }));
const port = Number(process.env.PORT ?? 8080);

server.listen(port, () => {
	jsonLog({ level: "info", message: "listening", port });
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.once(signal, () => {
		jsonLog({ level: "info", message: "shutting down", signal });
		server.close(async () => {
			await pool.end();
			await stopTelemetry();
			process.exit(0);
		});
		server.closeAllConnections();
	});
}
