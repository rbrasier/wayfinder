import "dotenv/config";
import { DEFAULT_TELEMETRY_SHUTDOWN_MS, shutdownWithin, startTelemetry } from "@wayfinder/adapters";
import { buildApp } from "./app.js";
import { buildContainer } from "./container.js";
import { loadEnv } from "./env.js";
import { startWorkers, stopWorkers } from "./workers.js";

const env = loadEnv();

// Configured from the standard OTEL_* environment; does nothing unless an OTLP
// endpoint (or OTEL_TRACES_EXPORTER=console) is set.
const telemetry = startTelemetry({ serviceName: "wayfinder-api", instrumentExpress: true, traceIncomingHttp: true });

const container = buildContainer(env);
const app = buildApp(container);

const server = app.listen(env.API_PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`[api] listening on http://localhost:${env.API_PORT}`);
});

startWorkers(container, env);

const shutdown = (signal: string) => {
  // eslint-disable-next-line no-console
  console.log(`[api] received ${signal}, shutting down`);
  stopWorkers(container);
  // Spans are batched, so flush them before exiting or the last few seconds are lost.
  server.close(async () => {
    if (telemetry) await shutdownWithin(telemetry, DEFAULT_TELEMETRY_SHUTDOWN_MS);
    process.exit(0);
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
