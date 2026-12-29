import assert from "node:assert/strict";
import { createBuiltinAuthenticator } from "@vias/auth";
import pg from "pg";
import { afterAll, beforeAll, test } from "vitest";
import { createFirstOwner } from "../deploy/owner/create.ts";
import { type Harness, startHarness } from "./helpers.ts";

let h: Harness;
let pool: pg.Pool;
beforeAll(async () => {
	h = await startHarness();
	const { host, port, user, database } = h.admin;
	// With no more rights than the deployment's `owner` job has.
	const options = "-c role=issue_tracker_auth";
	pool = new pg.Pool({ host, port, user, database, options });
});
afterAll(async () => {
	await pool?.end();
	await h?.close();
});

test("a deployment's owner is created only while nobody can sign in", async () => {
	const auth = createBuiltinAuthenticator({
		pool,
		secret: "a secret of the test, long enough",
		baseUrl: h.url,
	});
	const owner = (password: string) => ({
		name: "Olga",
		email: "olga@example.com",
		password,
	});

	assert.equal(
		await createFirstOwner(pool, auth, owner("one ".repeat(4))),
		false,
	);
	assert.equal(
		(await h.signIn("olga@example.com", "one ".repeat(4))).status,
		401,
	);

	await h.admin.query("DELETE FROM auth.accounts");
	assert.equal(
		await createFirstOwner(pool, auth, owner("two ".repeat(4))),
		true,
	);
	assert.equal(
		await createFirstOwner(pool, auth, owner("one ".repeat(4))),
		false,
	);
	assert.equal(
		(await h.signIn("olga@example.com", "two ".repeat(4))).status,
		200,
	);
});
