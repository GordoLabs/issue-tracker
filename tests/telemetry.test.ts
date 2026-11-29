import assert from "node:assert/strict";
import {
	AggregationTemporality,
	InMemoryMetricExporter,
	PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import {
	InMemorySpanExporter,
	SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace";
import { afterAll, beforeAll, test } from "vitest";
import { startTelemetry } from "../src/internal/telemetry.ts";
import { type Harness, startHarness } from "./helpers.ts";

const spans = new InMemorySpanExporter();
const metricsOut = new InMemoryMetricExporter(
	AggregationTemporality.CUMULATIVE,
);
const reader = new PeriodicExportingMetricReader({
	exporter: metricsOut,
	exportIntervalMillis: 60_000,
});

let stop: () => Promise<void>;
let h: Harness;
beforeAll(async () => {
	// Before the app is created, as in server.ts.
	stop = startTelemetry({
		spanProcessors: [new SimpleSpanProcessor({ exporter: spans })],
		metricReaders: [reader],
	});
	h = await startHarness();
});
afterAll(async () => {
	await h?.close();
	await stop?.();
});

test("a request is traced, joined to the caller's trace, and timed", async () => {
	spans.reset();
	const traceId = "0af7651916cd43dd8448eb211c80319c";
	const response = await fetch(`${h.url}/api/issues/backlog`, {
		headers: {
			"x-user-id": h.productManager.id,
			traceparent: `00-${traceId}-b7ad6b7169203331-01`,
		},
	});
	assert.equal(response.status, 200);
	await response.json();

	const finished = spans.getFinishedSpans();
	const server = finished.find(
		(span) => span.name === "GET /api/issues/backlog",
	);
	assert.ok(
		server,
		`no server span among: ${finished.map((span) => span.name)}`,
	);
	assert.equal(server.spanContext().traceId, traceId);
	assert.equal(server.attributes["http.route"], "/api/issues/backlog");
	assert.equal(server.attributes["http.response.status_code"], 200);

	const transaction = finished.find((span) => span.name === "db.transaction");
	assert.ok(transaction, "no database span");
	assert.equal(transaction.spanContext().traceId, traceId);
	assert.equal(
		transaction.parentSpanContext?.spanId,
		server.spanContext().spanId,
	);

	await reader.forceFlush();
	const names = metricsOut
		.getMetrics()
		.flatMap((batch) => batch.scopeMetrics)
		.flatMap((scope) => scope.metrics)
		.map((metric) => metric.descriptor.name);
	assert.ok(names.includes("http.server.request.duration"), String(names));
});

test("a failed request is traced with its error and the route template", async () => {
	spans.reset();
	const response = await fetch(`${h.url}/api/issues/999/status`, {
		method: "PUT",
		headers: { "x-user-id": h.assignee.id, "content-type": "application/json" },
		body: JSON.stringify({ status: "done" }),
	});
	assert.equal(response.status, 404);
	await response.json();

	const server = spans
		.getFinishedSpans()
		.find((span) => span.name === "PUT /api/issues/{number}/status");
	assert.ok(server);
	assert.equal(server.attributes["http.response.status_code"], 404);
	assert.equal(server.attributes["error.type"], "not_found");
});
