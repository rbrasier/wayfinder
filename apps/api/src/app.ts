import cors from "cors";
import express, { type Express } from "express";
import type { Container } from "./container.js";
import { errorHandler } from "./middleware/error-handler.js";
import { malformedAddressHandler } from "./middleware/malformed-address.js";
import { buildHealthRouter } from "./routes/health.js";
import { buildWebhooksRouter } from "./routes/webhooks.js";

export type MountApplication = (app: Express) => void;

export const buildApp = (container: Container, mountApplication?: MountApplication): Express => {
  const app = express();
  // First, so that neither the open CORS policy nor the JSON body limit below, which
  // are for webhooks, ever applies to it.
  mountApplication?.(app);

  app.use(cors());

  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  app.use("/health", buildHealthRouter(container));
  app.use("/v1/webhooks", buildWebhooksRouter(container));

  app.use(malformedAddressHandler, errorHandler(container));
  return app;
};
