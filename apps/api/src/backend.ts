import { once } from "node:events";
import express from "express";
import { DEFAULT_TELEMETRY_SHUTDOWN_MS, shutdownWithin, startTelemetry } from "@wayfinder/adapters";
import { z } from "zod";
import { mountApplication } from "./http/application.js";
import { getContainer } from "./lib/container.js";
import { emitSetupLink } from "./lib/setup-link.js";
import { malformedAddressHandler } from "./middleware/malformed-address.js";
import { recordCrashes, stopOnSignals } from "./process-lifecycle.js";

// The backend half of a combined deployment: started by the UI's launcher, reachable
// only from the same machine, and without the workers, which the `api` command still
// runs (ADR-071 §2).
const { BACKEND_PORT, UI_BACKEND_SECRET } = z
  .object({ BACKEND_PORT: z.coerce.number().int(), UI_BACKEND_SECRET: z.string() })
  .parse(process.env);

const telemetry = startTelemetry({ serviceName: "wayfinder-backend", instrumentExpress: true, traceIncomingHttp: true });

const app = express();
mountApplication(app, UI_BACKEND_SECRET);
app.use(malformedAddressHandler);

const server = app.listen(BACKEND_PORT, "127.0.0.1");
stopOnSignals({
  server,
  name: "backend",
  onStop: () => undefined,
  flush: async () => (telemetry ? shutdownWithin(telemetry, DEFAULT_TELEMETRY_SHUTDOWN_MS) : undefined),
});
recordCrashes((error, source) =>
  getContainer().services.errorLogger.log({
    level: "fatal",
    message: error.message,
    stack: error.stack ?? null,
    page: `process:${source}`,
    metadata: { source },
  }),
);

await once(server, "listening");
process.send?.("ready");
await emitSetupLink();
