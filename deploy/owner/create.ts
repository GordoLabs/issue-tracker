// The first account of a real deployment, from the answers given in the
// Deployer. Run on every start by deploy/compose.server.yaml, and does nothing
// once anyone can sign in: a changed password or a removed owner stays so.
// Sign-up is closed, so without it nobody could ever get in.
//
//   AUTH_DATABASE_URL=... AUTH_SECRET=... PUBLIC_URL=... \
//     OWNER_NAME=... OWNER_EMAIL=... OWNER_PASSWORD=... node deploy/owner/create.ts
import {
	type BuiltinAuthenticator,
	createBuiltinAuthenticator,
} from "@vias/auth";
import pg from "pg";

export interface Owner {
	name: string;
	email: string;
	password: string;
}

/** Whether it created the owner. */
export async function createFirstOwner(
	pool: pg.Pool,
	auth: BuiltinAuthenticator,
	owner: Owner,
): Promise<boolean> {
	const { rows } = await pool.query<{ taken: boolean }>(
		"SELECT EXISTS (SELECT FROM auth.accounts) AS taken",
	);
	if (rows[0]?.taken) return false;
	await auth.createUser(owner);
	return true;
}

if (import.meta.main) {
	const env = (name: string) => {
		const value = process.env[name];
		if (!value) throw new Error(`${name} is required`);
		return value;
	};
	const pool = new pg.Pool({ connectionString: env("AUTH_DATABASE_URL") });
	try {
		const created = await createFirstOwner(
			pool,
			createBuiltinAuthenticator({
				pool,
				secret: env("AUTH_SECRET"),
				baseUrl: env("PUBLIC_URL"),
			}),
			{
				name: env("OWNER_NAME"),
				email: env("OWNER_EMAIL"),
				password: env("OWNER_PASSWORD"),
			},
		);
		console.log(created ? "created the owner account" : "accounts exist");
	} finally {
		await pool.end();
	}
}
