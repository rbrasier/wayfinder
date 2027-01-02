import { connect, type AddressInfo } from "node:net";
import type { Server } from "node:http";
import { once } from "node:events";
import express, { type Express } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toExpressHandler, type WebHandler, type WebHandlerOptions } from "./web-handler.js";

const PUBLIC_ORIGIN = "https://app.example";
const servers: Server[] = [];

const start = async (handler: WebHandler, options: Partial<WebHandlerOptions> = {}): Promise<string> => {
  const app: Express = express();
  app.all(
    "/api/things/:id",
    toExpressHandler(handler, {
      publicOrigin: PUBLIC_ORIGIN,
      isTrustedCaller: () => false,
      onError: () => {},
      ...options,
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

const sendRaw = async (origin: string, lines: string[]): Promise<string> => {
  const socket = connect(Number(new URL(origin).port), "127.0.0.1");
  socket.end(`${lines.join("\r\n")}\r\n\r\n`);
  let answer = "";
  for await (const chunk of socket) answer += String(chunk);
  return answer;
};

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

describe("toExpressHandler", () => {
  it("gives the route its parameters, body and method", async () => {
    const origin = await start(async (request, { params }) =>
      Response.json({ id: (await params).id, method: request.method, body: await request.text() }),
    );

    const response = await fetch(`${origin}/api/things/a%2Fb`, { method: "POST", body: "hello" });

    expect(await response.json()).toEqual({ id: "a/b", method: "POST", body: "hello" });
  });

  it("shows the route the public address, so links and redirects it builds are reachable", async () => {
    const origin = await start((request) => Response.redirect(new URL("/login?x=1", request.url), 302));

    const response = await fetch(`${origin}/api/things/1`, { redirect: "manual" });

    expect(response.headers.get("location")).toBe("https://app.example/login?x=1");
  });

  it("sends status, headers and each cookie separately", async () => {
    const origin = await start(() => {
      const headers = new Headers({ "x-kind": "test" });
      headers.append("set-cookie", "a=1");
      headers.append("set-cookie", "b=2");
      return new Response("made", { status: 201, headers });
    });

    const response = await fetch(`${origin}/api/things/1`);

    expect(response.status).toBe(201);
    expect(response.headers.get("x-kind")).toBe("test");
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  });

  it("writes each chunk as the route produces it", async () => {
    let finish = () => {};
    const origin = await start(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("first"));
              finish = () => controller.close();
            },
          }),
        ),
    );

    const response = await fetch(`${origin}/api/things/1`);
    const first = await response.body!.getReader().read();

    expect(new TextDecoder().decode(first.value)).toBe("first");
    finish();
  });

  it("tells the route when the caller goes away", async () => {
    const cancelled = Promise.withResolvers<void>();
    const aborted = Promise.withResolvers<void>();
    const origin = await start((request) => {
      request.signal.addEventListener("abort", () => aborted.resolve());
      return new Response(
        new ReadableStream({
          start: (controller) => controller.enqueue(new Uint8Array([1])),
          cancel: () => cancelled.resolve(),
        }),
      );
    });
    const caller = new AbortController();

    const response = await fetch(`${origin}/api/things/1`, { signal: caller.signal });
    await response.body!.getReader().read();
    caller.abort();

    await Promise.all([cancelled.promise, aborted.promise]);
  });

  it("does not report an abort after a normal answer", async () => {
    const onAbort = vi.fn();
    const origin = await start((request) => {
      request.signal.addEventListener("abort", onAbort);
      return new Response("done");
    });

    await (await fetch(`${origin}/api/things/1`)).text();
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(onAbort).not.toHaveBeenCalled();
  });

  it("believes the visitor's identity only from a trusted caller", async () => {
    const handler: WebHandler = (request) => new Response(request.headers.get("x-ssl-client-verified") ?? "none");
    const headers = { "x-ssl-client-verified": "SUCCESS", "x-wayfinder-visitor-x-ssl-client-verified": "SUCCESS" };
    const untrusted = await start(handler);
    const trusted = await start(handler, { isTrustedCaller: () => true });

    expect(await (await fetch(`${untrusted}/api/things/1`, { headers })).text()).toBe("none");
    expect(await (await fetch(`${trusted}/api/things/1`, { headers })).text()).toBe("SUCCESS");
  });

  it("answers 500 without the reason, and reports it, when a route throws", async () => {
    const onError = vi.fn();
    const origin = await start(() => Promise.reject(new Error("secret detail")), { onError });

    const response = await fetch(`${origin}/api/things/1`);

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secret detail");
    expect(onError).toHaveBeenCalledOnce();
  });

  it("cuts the connection and keeps serving when a stream fails part-way", async () => {
    let attempts = 0;
    const origin = await start(() => {
      attempts += 1;
      if (attempts > 1) return new Response("fine");
      return new Response(
        new ReadableStream({
          start: (controller) => controller.enqueue(new Uint8Array([1])),
          pull: (controller) => controller.error(new Error("broke")),
        }),
      );
    });

    await expect(fetch(`${origin}/api/things/1`).then((response) => response.text())).rejects.toThrow();

    expect(await (await fetch(`${origin}/api/things/1`)).text()).toBe("fine");
  });

  it("answers 400 to a request it cannot represent, and keeps serving", async () => {
    const handler = vi.fn(() => new Response("fine"));
    const origin = await start(handler);

    const trace = await sendRaw(origin, ["TRACE /api/things/1 HTTP/1.1", "Host: x", "Connection: close"]);

    expect(trace).toContain("400 Bad Request");
    expect(handler).not.toHaveBeenCalled();
    expect((await fetch(`${origin}/api/things/1`)).status).toBe(200);
  });

  it("never takes the address from the request line", async () => {
    const origin = await start((request) => new Response(new URL(request.url).origin));

    const answer = await sendRaw(origin, [
      "GET http://evil.example/api/things/1 HTTP/1.1",
      "Host: evil.example",
      "Connection: close",
    ]);

    expect(answer).not.toContain("http://evil.example");
  });
});
