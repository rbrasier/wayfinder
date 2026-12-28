import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import { expect, it, vi } from "vitest";
import type { Container } from "../container.js";
import { errorHandler } from "./error-handler.js";

it("answers 400 to an address that is not valid percent-encoding, and logs nothing", async () => {
  const log = vi.fn();
  const app = express();
  app.get("/items/:id", (_request, response) => void response.end());
  app.use(errorHandler({ services: { errorLogger: { log } } } as unknown as Container));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");

  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/items/%E0%A4%A`);
  server.close();

  expect(response.status).toBe(400);
  expect(log).not.toHaveBeenCalled();
});
