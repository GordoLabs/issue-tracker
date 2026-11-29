import type { Pool, PoolClient } from "pg";
import { ApiError } from "./errors.ts";
import { inSpan } from "./telemetry.ts";
import { isUuid } from "./validation.ts";

export interface User {
	id: string;
	name: string;
}

export type Db = Pick<PoolClient, "query">;

export const noUser = () =>
	new ApiError(
		401,
		"unauthenticated",
		"send the id of the current user in the X-User-Id header",
	);

/**
 * Runs `work` in one transaction as the given user. The user id is set for
 * the transaction only, and it is what the row-level security policies read,
 * so nothing here can touch issues without a known user.
 */
export async function asUser<T>(
	pool: Pool,
	userId: unknown,
	work: (db: Db, user: User) => Promise<T>,
): Promise<T> {
	if (!isUuid(userId)) throw noUser();
	return inSpan(
		"db.transaction",
		{ "db.system.name": "postgresql" },
		async () => {
			const client = await pool.connect();
			try {
				await client.query("BEGIN");
				const { rows } = await client.query<{ name: string | null }>(
					`SELECT set_config('app.current_user_id', $1, true),
					(SELECT name FROM issue_tracker.users WHERE id = $1::uuid) AS name`,
					[userId],
				);
				const name = rows[0]?.name;
				if (typeof name !== "string") {
					throw new ApiError(
						401,
						"unauthenticated",
						"X-User-Id does not name a user",
					);
				}
				const result = await work(client, { id: userId, name });
				await client.query("COMMIT");
				return result;
			} catch (error) {
				await client.query("ROLLBACK").catch(() => {});
				throw error;
			} finally {
				client.release();
			}
		},
	);
}
