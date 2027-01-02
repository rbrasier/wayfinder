// The application behind the UI function: everything under /api, answered as a
// stream because a chat turn runs for minutes (ADR-071, ADR-056).
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { buildApp } from "../../../apps/api/src/app.js";
import { mountApplication } from "../../../apps/api/src/http/application.js";
import { getContainer } from "./container.js";
import { streamThroughServer } from "./stream-through-server.js";

const startServer = async (): Promise<number> => {
  const container = await getContainer();
  const secret = process.env.UI_BACKEND_SECRET;
  if (!secret) throw new Error("UI_BACKEND_SECRET is not set.");
  const app = buildApp(container, (target) => mountApplication(target, secret));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
};

let port: number | null = null;

export const handler = awslambda.streamifyResponse(async (event, responseStream) => {
  // Set only on success, so that after a failed start the next invocation tries again.
  port ??= await startServer();
  await streamThroughServer(port, event, (head) =>
    awslambda.HttpResponseStream.from(responseStream, { ...head }),
  );
});
