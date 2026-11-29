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
			`POST /api/issues HTTP/1.1\r\nHost: x\r\nCookie: ${h.cookieOf(h.reporter)}\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n`,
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

test("a change another site starts in a signed-in browser is refused", async () => {
	const send = (origin: string) =>
		fetch(`${h.url}/api/issues`, {
			method: "POST",
			// What a cross-site form can send without asking permission first.
			headers: {
				cookie: h.cookieOf(h.reporter),
				"content-type": "text/plain",
				origin,
			},
			body: JSON.stringify({ title: "Not my idea" }),
		});
	const refused = await send("https://evil.example");
	assert.equal(refused.status, 403);
	assert.equal((await refused.json()).error.code, "forbidden");
	const { issues } = (await h.as(h.reporter).get("/api/issues/reported-by-me"))
		.body;
	assert.equal(
		issues.some((issue: { title: string }) => issue.title === "Not my idea"),
		false,
	);
	assert.equal((await send(h.url)).status, 201);
});
