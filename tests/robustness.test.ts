import assert from "node:assert/strict";
import { connect } from "node:net";
import { afterAll, beforeAll, test } from "vitest";
import { type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
	h = await startHarness();
});
afterAll(() => h?.close());

/** Sends raw bytes and resolves with whatever comes back before the socket goes quiet. */
function raw(request: string, waitMs: number): Promise<string> {
	const { hostname, port } = new URL(h.url);
	return new Promise((resolve, reject) => {
		let received = "";
		const socket = connect(Number(port), hostname, () => socket.write(request));
		socket.on("data", (chunk) => {
			received += chunk;
		});
		socket.on("error", reject);
		socket.on("close", () => resolve(received));
		setTimeout(() => socket.destroy(), waitMs);
	});
}

test("a request target that is not a URL is a 404, not a crash", async () => {
	for (const target of ["//", "//?x", "/%"]) {
		const reply = await raw(
			`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
			2000,
		);
		assert.match(reply, /^HTTP\/1\.1 404 /, target);
	}
	assert.equal((await h.as(null).get("/healthz")).status, 200);
});

test("requests that never send their body hold no database connection", async () => {
	// More stalled requests than the pool has connections.
	const stalled = Array.from({ length: 30 }, () =>
		raw(
			`POST /api/issues HTTP/1.1\r\nHost: x\r\nX-User-Id: ${h.reporter.id}\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n`,
			1500,
		),
	);
	await new Promise((resolve) => setTimeout(resolve, 300));

	const started = performance.now();
	const reply = await h
		.as(h.reporter)
		.post("/api/issues", { title: "Still served" });
	assert.equal(reply.status, 201);
	assert.ok(performance.now() - started < 1000, "the API stalled");
	await Promise.all(stalled);
});
