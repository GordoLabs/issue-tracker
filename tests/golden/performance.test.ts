import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, test } from "vitest";
import { type Harness, startHarness } from "../helpers.ts";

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
	h = await startHarness();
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

	/** One request from the mix a working team produces: mostly reading lists. */
	async function request(user: number, step: number): Promise<number> {
		const client = h.as(people[user % people.length]);
		const pick = (user * 7 + step) % 10;
		const started = performance.now();
		const reply =
			pick < 6
				? await client.get("/api/issues/backlog")
				: pick < 7
					? await client.get("/api/issues/assigned-to-me")
					: pick < 8
						? await client.get("/api/issues/reported-by-me")
						: pick < 9
							? await client.post("/api/issues", {
									title: `Load ${user}-${step}`,
								})
							: await client.put(
									`/api/issues/${1 + ((user * 31 + step) % BACKLOG_SIZE)}/priority`,
									{ priority: priorities[step % priorities.length] },
								);
		const elapsed = performance.now() - started;
		assert.ok(reply.status < 300, `status ${reply.status}`);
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
		`${timings.length} requests from ${concurrentUsers} concurrent users: p50 ${median.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms (budget ${p95Ms} ms)`,
	);
	assert.ok(p95 < p95Ms, `p95 was ${p95.toFixed(0)} ms, budget is ${p95Ms} ms`);
});
