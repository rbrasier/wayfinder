import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import { expect, it, vi } from "vitest";
import { malformedAddressHandler } from "./malformed-address.js";

it("answers 400 to an address that is not valid percent-encoding, before the error log sees it", async () => {
  const nextHandler = vi.fn((_error, _request, response, _next) => void response.status(500).end());
  const app = express();
  app.get("/items/:id", (_request, response) => void response.end());
  app.use(malformedAddressHandler, nextHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");

  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/items/%E0%A4%A`);
  server.close();

  expect(response.status).toBe(400);
  expect(nextHandler).not.toHaveBeenCalled();
});
