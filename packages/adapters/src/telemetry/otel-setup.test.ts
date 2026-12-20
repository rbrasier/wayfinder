import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  buildSdkConfiguration,
  flushTelemetryOnSignals,
  serviceNameFrom,
  shutdownWithin,
  startTelemetry,
  telemetryExporterFrom,
} from "./otel-setup";

describe("serviceNameFrom", () => {
  it("uses the app's own name when OTEL_SERVICE_NAME is not set", () => {
    expect(serviceNameFrom("wayfinder-web", {})).toBe("wayfinder-web");
  });

  it("treats an empty OTEL_SERVICE_NAME as not set", () => {
    expect(serviceNameFrom("wayfinder-api", { OTEL_SERVICE_NAME: "" })).toBe("wayfinder-api");
  });

  it("keeps a name the operator set", () => {
    expect(serviceNameFrom("wayfinder-api", { OTEL_SERVICE_NAME: "custom-api" })).toBe("custom-api");
  });
});

describe("telemetryExporterFrom", () => {
  it("exports over OTLP when an endpoint is set", () => {
    expect(telemetryExporterFrom({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318" })).toBe("otlp");
    expect(telemetryExporterFrom({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://collector:4318/v1/traces" })).toBe(
      "otlp",
    );
  });

  it("prints to the console when asked, with or without an endpoint", () => {
    expect(telemetryExporterFrom({ OTEL_TRACES_EXPORTER: "console" })).toBe("console");
  });

  // The OpenTelemetry standard's off switch: an endpoint left in a shared .env
  // must not override it.
  it("is off when OTEL_TRACES_EXPORTER is none, even with an endpoint", () => {
    expect(
      telemetryExporterFrom({ OTEL_TRACES_EXPORTER: "none", OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318" }),
    ).toBeNull();
  });

  it("is off when nothing is set, or only blank values", () => {
    expect(telemetryExporterFrom({})).toBeNull();
    expect(telemetryExporterFrom({ OTEL_EXPORTER_OTLP_ENDPOINT: "" })).toBeNull();
  });
});

describe("buildSdkConfiguration", () => {
  const instrumentationNames = (instrumentExpress: boolean) =>
    buildSdkConfiguration(
      { serviceName: "wayfinder-api", instrumentExpress, traceIncomingHttp: true },
      "console",
      {},
    ).instrumentations.map((instrumentation) => instrumentation.instrumentationName);

  // Node's fetch is undici, which the http instrumentation does not see.
  it("traces http and fetch, and Express only where asked", () => {
    expect(instrumentationNames(true)).toEqual([
      "@opentelemetry/instrumentation-http",
      "@opentelemetry/instrumentation-undici",
      "@opentelemetry/instrumentation-express",
    ]);
    expect(instrumentationNames(false)).toEqual([
      "@opentelemetry/instrumentation-http",
      "@opentelemetry/instrumentation-undici",
    ]);
  });

  // The default host and process detectors send the command line, executable
  // path, PID and host name with every span.
  it("describes the service from the environment only", () => {
    const configuration = buildSdkConfiguration(
      { serviceName: "wayfinder-web", instrumentExpress: false, traceIncomingHttp: false },
      "otlp",
      {},
    );

    expect(configuration.resourceDetectors.map((detector) => detector.constructor.name)).toEqual(["EnvDetector"]);
  });

  // Passed to the SDK rather than written into the environment, so the name
  // holds whatever environment object the caller gives.
  it("names the service, letting OTEL_SERVICE_NAME win", () => {
    const options = { serviceName: "wayfinder-web", instrumentExpress: false, traceIncomingHttp: false };

    expect(buildSdkConfiguration(options, "otlp", {}).serviceName).toBe("wayfinder-web");
    expect(buildSdkConfiguration(options, "otlp", { OTEL_SERVICE_NAME: "custom" }).serviceName).toBe("custom");
  });

  it("sends traces only", () => {
    const configuration = buildSdkConfiguration(
      { serviceName: "wayfinder-web", instrumentExpress: false, traceIncomingHttp: false },
      "otlp",
      {},
    );

    expect(configuration.metricReaders).toEqual([]);
    expect(configuration.logRecordProcessors).toEqual([]);
    expect(configuration.spanProcessors).toHaveLength(1);
  });
});

describe("startTelemetry", () => {
  it("starts nothing when no exporter is configured", () => {
    expect(
      startTelemetry({ serviceName: "wayfinder-api", instrumentExpress: true, traceIncomingHttp: true }, {}),
    ).toBeNull();
  });
});

describe("shutdownWithin", () => {
  it("waits for the flush when it finishes in time", async () => {
    const shutdown = vi.fn(async () => undefined);

    await shutdownWithin({ shutdown }, 1000);

    expect(shutdown).toHaveBeenCalledOnce();
  });

  // An unreachable collector must not hold a deploy's shutdown hostage.
  it("gives up when the flush outlasts the timeout", async () => {
    const started = Date.now();

    await shutdownWithin({ shutdown: () => new Promise<void>(() => undefined) }, 20);

    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("swallows a failed flush", async () => {
    await expect(shutdownWithin({ shutdown: async () => Promise.reject(new Error("down")) }, 1000)).resolves.toBe(
      undefined,
    );
  });
});

describe("flushTelemetryOnSignals", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("flushes once on SIGTERM or SIGINT and leaves exiting to the process's own handler", async () => {
    const processLike = new EventEmitter();
    processLike.on("SIGTERM", () => undefined);
    const shutdown = vi.fn(async () => undefined);
    const reRaise = vi.fn();

    flushTelemetryOnSignals({ shutdown }, { processLike, timeoutMs: 1000, reRaise });
    processLike.emit("SIGTERM");
    processLike.emit("SIGINT");
    await settle();

    expect(shutdown).toHaveBeenCalledOnce();
    expect(reRaise).not.toHaveBeenCalled();
  });

  // A listener replaces Node's default exit on a signal; with no other handler
  // the process would never stop, so the signal is raised again once flushed.
  it("raises the signal again after the flush when nothing else handles it", async () => {
    const processLike = new EventEmitter();
    const order: string[] = [];
    const shutdown = vi.fn(async () => {
      order.push("flushed");
    });
    const reRaise = vi.fn((signal: NodeJS.Signals) => {
      order.push(`raised ${signal}`);
    });

    flushTelemetryOnSignals({ shutdown }, { processLike, timeoutMs: 1000, reRaise });
    processLike.emit("SIGINT");
    await settle();

    expect(order).toEqual(["flushed", "raised SIGINT"]);
  });
});
