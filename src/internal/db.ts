import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import type { SchemaUser } from "../../contracts/openapi.gen.ts";
import { ApiError, noUser } from "./errors.ts";
import { inSpan } from "./telemetry.ts";
import { isUuid } from "./validation.ts";

export type User = SchemaUser;
export type Database = NodePgDatabase;
/** A database handle inside `asUser`: every query runs as the current user. */
export type Db = Parameters<Parameters<Database["transaction"]>[0]>[0];

export const connect = (pool: Pool): Database => drizzle(pool);

/**
 * Runs `work` in one transaction as the given user. The user id is set for
 * the transaction only, and it is what the row-level security policies read,
 * so nothing here can touch issues without a known user.
 */
export async function asUser<T>(
	database: Database,
	userId: unknown,
	work: (db: Db, user: User) => Promise<T>,
): Promise<T> {
	if (!isUuid(userId)) throw noUser();
	return inSpan("db.transaction", { "db.system.name": "postgresql" }, () =>
		database.transaction(async (db) => {
			const { rows } = await db.execute<{ name: string | null }>(sql`
				SELECT set_config('app.current_user_id', ${userId}, true),
					(SELECT name FROM issue_tracker.users WHERE id = ${userId}::uuid) AS name`);
			const name = rows[0]?.name;
			if (typeof name !== "string") {
				throw new ApiError(
					401,
					"unauthenticated",
					"X-User-Id does not name a user",
				);
			}
			return work(db, { id: userId, name });
		}),
	);
}
