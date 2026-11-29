import {
	context,
	type Histogram,
	logs,
	metrics,
	propagation,
	SeverityNumber,
	type Span,
	SpanStatusCode,
	trace,
} from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
	BatchLogRecordProcessor,
	LoggerProvider,
	type LogRecordProcessor,
} from "@opentelemetry/sdk-logs";
import {
	MeterProvider,
	type MetricReader,
	PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import {
	BatchSpanProcessor,
	type SpanProcessor,
	TracerProvider,
} from "@opentelemetry/sdk-trace";

export const SERVICE_NAME = "issue-tracker";

export interface TelemetryOptions {
	spanProcessors: SpanProcessor[];
	metricReaders: MetricReader[];
	logRecordProcessors: LogRecordProcessor[];
}

/**
 * Registers the OpenTelemetry providers and returns a function that flushes
 * and stops them. Until this is called every span, metric and log record is a
 * no-op; `jsonLog` still writes its line to stdout.
 */
export function startTelemetry(options: TelemetryOptions): () => Promise<void> {
	const resource = resourceFromAttributes({
		"service.name": process.env.OTEL_SERVICE_NAME ?? SERVICE_NAME,
	});
	const tracerProvider = new TracerProvider({
		resource,
		spanProcessors: options.spanProcessors,
	});
	const meterProvider = new MeterProvider({
		resource,
		readers: options.metricReaders,
	});
	const loggerProvider = new LoggerProvider({
		resource,
		processors: options.logRecordProcessors,
	});
	const contextManager = new AsyncLocalStorageContextManager().enable();

	context.setGlobalContextManager(contextManager);
	propagation.setGlobalPropagator(new W3CTraceContextPropagator());
	trace.setGlobalTracerProvider(tracerProvider);
	metrics.setGlobalMeterProvider(meterProvider);
	logs.setGlobalLoggerProvider(loggerProvider);

	return async () => {
		await Promise.allSettled([
			tracerProvider.shutdown(),
			meterProvider.shutdown(),
			loggerProvider.shutdown(),
		]);
		trace.disable();
		metrics.disable();
		logs.disable();
		propagation.disable();
		context.disable();
	};
}

/**
 * Exports traces, metrics and logs over OTLP/HTTP when OTEL_EXPORTER_OTLP_ENDPOINT
 * is set. The exporters read the endpoint and headers from the standard
 * OTEL_EXPORTER_OTLP_* variables.
 */
export function startTelemetryFromEnv(): () => Promise<void> {
	if (!process.env.OTEL_EXPORTER_OTLP_ENDPOINT) return async () => {};
	return startTelemetry({
		spanProcessors: [
			new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }),
		],
		metricReaders: [
			new PeriodicExportingMetricReader({
				exporter: new OTLPMetricExporter(),
				exportIntervalMillis: Number(
					process.env.OTEL_METRIC_EXPORT_INTERVAL ?? 15_000,
				),
			}),
		],
		logRecordProcessors: [
			new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() }),
		],
	});
}

export const tracer = () => trace.getTracer(SERVICE_NAME);
const meter = () => metrics.getMeter(SERVICE_NAME);

/** Request duration by method, route and status: the performance budget's metric. */
export const requestDuration = (): Histogram =>
	meter().createHistogram("http.server.request.duration", {
		unit: "s",
		description: "Duration of HTTP server requests",
		advice: {
			explicitBucketBoundaries: [
				0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.5, 1, 2.5, 5,
			],
		},
	});

export const issuesCreated = () =>
	meter().createCounter("issue_tracker.issues.created", {
		description: "Issues created",
	});

/** Runs `work` inside a child span, recording a thrown error on it. */
export async function inSpan<T>(
	name: string,
	attributes: Record<string, string | number>,
	work: (span: Span) => Promise<T>,
): Promise<T> {
	return tracer().startActiveSpan(name, { attributes }, async (span) => {
		try {
			return await work(span);
		} catch (error) {
			span.setStatus({ code: SpanStatusCode.ERROR });
			throw error;
		} finally {
			span.end();
		}
	});
}

export type Log = (entry: Record<string, unknown>) => void;

const SEVERITY: Record<string, SeverityNumber> = {
	debug: SeverityNumber.DEBUG,
	info: SeverityNumber.INFO,
	warn: SeverityNumber.WARN,
	error: SeverityNumber.ERROR,
};

const attributeValue = (value: unknown): string | number | boolean =>
	typeof value === "string" ||
	typeof value === "number" ||
	typeof value === "boolean"
		? value
		: JSON.stringify(value);

/**
 * One JSON object per line on stdout, and the same entry as an OpenTelemetry
 * log record: `message` is the body, `level` the severity, every other field
 * an attribute. Both carry the active span's trace and span ids; the record
 * takes them from the active context.
 */
export const jsonLog: Log = (entry) => {
	const spanContext = trace.getActiveSpan()?.spanContext();
	process.stdout.write(
		`${JSON.stringify({
			time: new Date().toISOString(),
			...entry,
			...(spanContext
				? { trace_id: spanContext.traceId, span_id: spanContext.spanId }
				: {}),
		})}\n`,
	);

	const { level, message, ...fields } = entry;
	const severityText = typeof level === "string" ? level : "info";
	logs.getLogger(SERVICE_NAME).emit({
		severityNumber: SEVERITY[severityText] ?? SeverityNumber.UNSPECIFIED,
		severityText,
		body: attributeValue(message ?? ""),
		attributes: Object.fromEntries(
			Object.entries(fields)
				.filter(([, value]) => value !== undefined && value !== null)
				.map(([key, value]) => [key, attributeValue(value)]),
		),
	});
};
