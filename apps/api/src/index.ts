import "dotenv/config";
import { DEFAULT_TELEMETRY_SHUTDOWN_MS, shutdownWithin, startTelemetry } from "@wayfinder/adapters";
import { buildApp, type MountApplication } from "./app.js";
import { buildContainer } from "./container.js";
import { loadEnv, type Env } from "./env.js";
import { recordCrashes, stopOnSignals } from "./process-lifecycle.js";
import { startWorkers, stopWorkers } from "./workers.js";

const env = loadEnv();

// Configured from the standard OTEL_* environment; does nothing unless an OTLP
// endpoint (or OTEL_TRACES_EXPORTER=console) is set.
const telemetry = startTelemetry({ serviceName: "wayfinder-api", instrumentExpress: true, traceIncomingHttp: true });

const container = buildContainer(env);

// Loaded only in a split deployment. Without the secret this process serves health
// and webhooks as it always has, needs no variable it did not need before, and does
// not build the application's container (ADR-071 §2).
const loadApplication = async ({ UI_BACKEND_SECRET }: Env): Promise<MountApplication | undefined> => {
  if (!UI_BACKEND_SECRET) return undefined;
  const { mountApplication } = await import("./http/application.js");
  return (app) => mountApplication(app, UI_BACKEND_SECRET);
};

const app = buildApp(container, await loadApplication(env));

const server = app.listen(env.API_PORT, () => {
  console.log(`[api] listening on http://localhost:${env.API_PORT}`);
});

startWorkers(container, env);

stopOnSignals({
  server,
  name: "api",
  onStop: () => stopWorkers(container),
  // Spans are batched, so flush them before exiting or the last few seconds are lost.
  flush: async () => (telemetry ? shutdownWithin(telemetry, DEFAULT_TELEMETRY_SHUTDOWN_MS) : undefined),
});

if (env.UI_BACKEND_SECRET) {
  recordCrashes((error, source) =>
    container.services.errorLogger.log({
      level: "fatal",
      message: error.message,
      stack: error.stack ?? null,
      page: `process:${source}`,
      metadata: { source },
    }),
  );
  const { emitSetupLink } = await import("./lib/setup-link.js");
  await emitSetupLink();
}
