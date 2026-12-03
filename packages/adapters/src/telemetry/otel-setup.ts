import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { ExpressInstrumentation } from "@opentelemetry/instrumentation-express";
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { UndiciInstrumentation } from "@opentelemetry/instrumentation-undici";
import { NodeSDK, resources, type NodeSDKConfiguration } from "@opentelemetry/sdk-node";
import { BatchSpanProcessor, ConsoleSpanExporter, SimpleSpanProcessor, type SpanProcessor } from "@opentelemetry/sdk-trace-node";
import { RedactingSpanExporter } from "./redacting-span-exporter";
import { redactHttpRequestUrls, redactUndiciRequestUrls } from "./request-hooks";

export interface TelemetryOptions {
  // Used only when OTEL_SERVICE_NAME is unset.
  readonly serviceName: string;
  // The api runs on Express; the web app does not.
  readonly instrumentExpress: boolean;
  // Next.js opens its own SERVER span for each request and reads `traceparent`
  // from it, so web leaves incoming requests to Next and traces outgoing only.
  // Disabled rather than ignored: an ignored request runs with tracing
  // suppressed, which silences Next's spans as well.
  readonly traceIncomingHttp: boolean;
}

export interface TelemetryHandle {
  shutdown(): Promise<void>;
}

export type TelemetryExporter = "otlp" | "console";

// Configured only from the standard OTEL_* environment: OTEL_SERVICE_NAME and
// OTEL_RESOURCE_ATTRIBUTES through the env resource detector, the collector
// through OTEL_EXPORTER_OTLP_ENDPOINT (and its _HEADERS, _TRACES_ENDPOINT and so
// on). OTEL_TRACES_EXPORTER=console prints spans instead; =none turns tracing off.
export const telemetryExporterFrom = (environment: NodeJS.ProcessEnv): TelemetryExporter | null => {
  const requested = environment.OTEL_TRACES_EXPORTER?.trim().toLowerCase();
  if (requested === "none") return null;
  if (requested === "console") return "console";
  const endpoint = environment.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || environment.OTEL_EXPORTER_OTLP_ENDPOINT;
  return endpoint ? "otlp" : null;
};

// OTEL_SERVICE_NAME wins when set, so one shared .env still gives web and api
// their own names.
export const serviceNameFrom = (defaultName: string, environment: NodeJS.ProcessEnv): string =>
  environment.OTEL_SERVICE_NAME || defaultName;

const spanProcessorFor = (exporter: TelemetryExporter): SpanProcessor =>
  exporter === "console"
    ? new SimpleSpanProcessor(new RedactingSpanExporter(new ConsoleSpanExporter()))
    : new BatchSpanProcessor(new RedactingSpanExporter(new OTLPTraceExporter()));

export interface TelemetrySdkConfiguration {
  readonly serviceName: string;
  readonly spanProcessors: SpanProcessor[];
  readonly metricReaders: NonNullable<NodeSDKConfiguration["metricReaders"]>;
  readonly logRecordProcessors: NonNullable<NodeSDKConfiguration["logRecordProcessors"]>;
  readonly resourceDetectors: resources.ResourceDetector[];
  readonly instrumentations: Array<HttpInstrumentation | UndiciInstrumentation | ExpressInstrumentation>;
}

export const buildSdkConfiguration = (
  options: TelemetryOptions,
  exporter: TelemetryExporter,
  environment: NodeJS.ProcessEnv,
): TelemetrySdkConfiguration => {
  const http = new HttpInstrumentation({
    requestHook: redactHttpRequestUrls,
    disableIncomingRequestInstrumentation: !options.traceIncomingHttp,
  });
  // Node's fetch is undici, which the http instrumentation does not see: this
  // gives every fetch a client span and a traceparent header.
  const fetch = new UndiciInstrumentation({ requestHook: redactUndiciRequestUrls });
  const instrumentations = options.instrumentExpress ? [http, fetch, new ExpressInstrumentation()] : [http, fetch];

  return {
    serviceName: serviceNameFrom(options.serviceName, environment),
    spanProcessors: [spanProcessorFor(exporter)],
    // Traces only. Left unset, NodeSDK also starts OTLP metric and log exporters
    // from the same environment.
    metricReaders: [],
    logRecordProcessors: [],
    // The env detector only: the defaults add the host and process detectors,
    // which send the command line, executable path, PID and host name.
    resourceDetectors: [resources.envDetector],
    instrumentations,
  };
};

let running: TelemetryHandle | null = null;

// Returns a handle to flush and stop tracing, or null when no exporter is configured.
export const startTelemetry = (
  options: TelemetryOptions,
  environment: NodeJS.ProcessEnv = process.env,
): TelemetryHandle | null => {
  if (running) return running;
  const exporter = telemetryExporterFrom(environment);
  if (!exporter) return null;

  const sdk = new NodeSDK(buildSdkConfiguration(options, exporter, environment));
  sdk.start();
  running = { shutdown: () => sdk.shutdown() };
  return running;
};

export const DEFAULT_TELEMETRY_SHUTDOWN_MS = 3_000;

// A flush to an unreachable collector must not hold a deploy's shutdown hostage.
export const shutdownWithin = async (handle: TelemetryHandle, timeoutMs: number): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([handle.shutdown().catch(() => undefined), timeout]);
  clearTimeout(timer);
};

type SignalTarget = Pick<NodeJS.EventEmitter, "once" | "off" | "listenerCount">;

const TERMINATION_SIGNALS: readonly NodeJS.Signals[] = ["SIGTERM", "SIGINT"];

/**
 * Flushes buffered spans when SIGTERM or SIGINT arrives. Where the process has
 * its own handler that decides when to exit (Next.js), this runs alongside it
 * and is best effort. Where nothing else handles the signal, this listener has
 * replaced Node's default exit, so the signal is raised again once flushed.
 */
export const flushTelemetryOnSignals = (
  handle: TelemetryHandle,
  options: {
    processLike?: SignalTarget;
    timeoutMs?: number;
    reRaise?: (signal: NodeJS.Signals) => void;
  } = {},
): void => {
  const processLike = options.processLike ?? process;
  const reRaise = options.reRaise ?? ((signal) => process.kill(process.pid, signal));
  const listeners = new Map<NodeJS.Signals, () => void>();

  const flush = async (signal: NodeJS.Signals): Promise<void> => {
    for (const [name, listener] of listeners) processLike.off(name, listener);
    await shutdownWithin(handle, options.timeoutMs ?? DEFAULT_TELEMETRY_SHUTDOWN_MS);
    if (processLike.listenerCount(signal) === 0) reRaise(signal);
  };

  for (const signal of TERMINATION_SIGNALS) {
    const listener = (): void => void flush(signal);
    listeners.set(signal, listener);
    processLike.once(signal, listener);
  }
};
