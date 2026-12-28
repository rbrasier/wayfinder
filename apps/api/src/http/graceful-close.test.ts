import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { closeWithin } from "./graceful-close.js";

const servers: Server[] = [];

const start = async (listener: RequestListener) => {
  const server = createServer(listener);
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

afterEach(() => {
  for (const server of servers.splice(0)) server.closeAllConnections();
});

describe("closeWithin", () => {
  it("lets a request in progress finish", async () => {
    let finish = () => {};
    const { server, url } = await start((_request, response) => {
      response.write("first ");
      finish = () => void response.end("last");
    });
    const response = await fetch(url);

    const closed = closeWithin(server, 5_000);
    finish();

    expect(await response.text()).toBe("first last");
    await closed;
  });

  it("cuts off what is still open at the deadline", async () => {
    const { server, url } = await start((_request, response) => void response.write("never ends"));
    const response = await fetch(url);

    await closeWithin(server, 50);

    await expect(response.text()).rejects.toThrow();
  });
});
