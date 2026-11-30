import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { afterAll, beforeAll, test } from "vitest";
import { assertInContract } from "../contract.ts";
import { type Harness, type Reply, startHarness } from "../helpers.ts";

const REQUIREMENT = "ISSUES-R019";
/** Issues already in the backlog when the load starts. */
const BACKLOG_SIZE = 300;
const REQUESTS_PER_USER = 20;

/** The budget is read from the spec, so the number lives in one place. */
function budget(): { p95Ms: number; concurrentUsers: number } {
	const spec = readFileSync(new URL("../../SPEC.md", import.meta.url), "utf8");
	const section =
		spec.split(`### ${REQUIREMENT}:`)[1]?.split("\n### ")[0] ?? "";
	const match = section.match(
		/\*\*Budget:\*\* p95 response under (\d+) ms, (\d+) concurrent users/,
	);
	assert.ok(match, `${REQUIREMENT} has no budget this test can read`);
	return { p95Ms: Number(match[1]), concurrentUsers: Number(match[2]) };
}

let h: Harness;
beforeAll(async () => {
	// The API runs in its own process, as in production: in the test's
	// process it would share one thread with the load generator.
	h = await startHarness({ api: "process" });
	await h.admin.query("SELECT set_config('app.current_user_id', $1, false)", [
		h.reporter.id,
	]);
	await h.admin.query(
		`INSERT INTO issue_tracker.issues (title, impact)
		SELECT 'Seeded issue ' || n,
			(ARRAY['high', 'medium', 'low', NULL])[1 + n % 4]::issue_tracker.issue_impact
		FROM generate_series(1, $1::int) n`,
		[BACKLOG_SIZE],
	);
	await h.admin.query(
		`UPDATE issue_tracker.issues SET
			assignee_id = CASE WHEN number % 3 = 0 THEN $1::uuid END,
			priority = (ARRAY['urgent', 'high', 'medium', 'low', NULL])[1 + number % 5]::issue_tracker.issue_priority`,
		[h.assignee.id],
	);
});
afterAll(() => h?.close());

test(`[${REQUIREMENT}] the API answers within its budget under concurrent load`, async () => {
	const { p95Ms, concurrentUsers } = budget();
	const people = [h.reporter, h.triager, h.productManager, h.assignee];
	const priorities = ["urgent", "high", "medium", "low"];

	/**
	 * Every reply, checked against the contract after the clock stops: the
	 * check is the test's own work, and timing it would measure the test
	 * instead of the API.
	 */
	const replies: { method: string; path: string; reply: Reply }[] = [];

	/** One request from the mix a working team produces: mostly reading lists. */
	async function request(user: number, step: number): Promise<number> {
		const client = h.as(people[user % people.length], {
			checkContract: false,
		});
		const pick = (user * 7 + step) % 10;
		const [method, path, body] =
			pick < 6
				? ["GET", "/api/issues/backlog"]
				: pick < 7
					? ["GET", "/api/issues/assigned-to-me"]
					: pick < 8
						? ["GET", "/api/issues/reported-by-me"]
						: pick < 9
							? ["POST", "/api/issues", { title: `Load ${user}-${step}` }]
							: [
									"PUT",
									`/api/issues/${1 + ((user * 31 + step) % BACKLOG_SIZE)}/priority`,
									{ priority: priorities[step % priorities.length] },
								];
		const started = performance.now();
		const reply =
			method === "GET"
				? await client.get(path)
				: method === "POST"
					? await client.post(path, body)
					: await client.put(path, body);
		const elapsed = performance.now() - started;
		replies.push({ method, path, reply });
		return elapsed;
	}

	// Warm the connection pool and the JIT before measuring.
	await Promise.all(Array.from({ length: 20 }, (_, user) => request(user, 0)));

	const timings = (
		await Promise.all(
			Array.from({ length: concurrentUsers }, async (_, user) => {
				const mine: number[] = [];
				for (let step = 0; step < REQUESTS_PER_USER; step++) {
					mine.push(await request(user, step));
				}
				return mine;
			}),
		)
	)
		.flat()
		.sort((a, b) => a - b);

	const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
	const median = timings[Math.floor(timings.length / 2)];
	console.log(
		`${timings.length} requests from ${concurrentUsers} concurrent users: p50 ${median.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms (budget ${p95Ms} ms) on ${availableParallelism()} cores`,
	);
	for (const { method, path, reply } of replies) {
		assert.ok(reply.status < 300, `${method} ${path}: status ${reply.status}`);
		assertInContract(method, path, reply.status, reply.body);
	}
	assert.ok(p95 < p95Ms, `p95 was ${p95.toFixed(0)} ms, budget is ${p95Ms} ms`);
});
