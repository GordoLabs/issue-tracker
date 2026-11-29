// Development and test users, one per persona. Run by the Compose `seed`
// service and by the test harness, never by a migration: these are four
// working sign-ins, and a real deployment must not be handed them.
//
//   AUTH_DATABASE_URL=... AUTH_SECRET=... PUBLIC_URL=... DEV_USER_PASSWORD=... \
//     node deploy/dev-seed/users.ts
import {
	AuthError,
	type BuiltinAuthenticator,
	createBuiltinAuthenticator,
} from "@fias/auth";
import pg from "pg";

export const DEV_USERS = [
	{ email: "rosa@example.com", name: "Rosa (reporter)" },
	{ email: "tariq@example.com", name: "Tariq (triager)" },
	{ email: "priya@example.com", name: "Priya (product manager)" },
	{ email: "asha@example.com", name: "Asha (assignee)" },
] as const;

/** Adds the users that are missing, all with the same password. */
export async function seedDevUsers(
	auth: BuiltinAuthenticator,
	password: string,
): Promise<void> {
	for (const user of DEV_USERS) {
		try {
			await auth.createUser({ ...user, password });
		} catch (error) {
			if (error instanceof AuthError && error.code === "email_taken") continue;
			throw error;
		}
	}
}

if (import.meta.main) {
	const env = (name: string) => {
		const value = process.env[name];
		if (!value) throw new Error(`${name} is required`);
		return value;
	};
	const pool = new pg.Pool({ connectionString: env("AUTH_DATABASE_URL") });
	try {
		await seedDevUsers(
			createBuiltinAuthenticator({
				pool,
				secret: env("AUTH_SECRET"),
				baseUrl: env("PUBLIC_URL"),
			}),
			env("DEV_USER_PASSWORD"),
		);
		console.log(
			`development users: ${DEV_USERS.map((user) => user.email).join(", ")}`,
		);
	} finally {
		await pool.end();
	}
}
