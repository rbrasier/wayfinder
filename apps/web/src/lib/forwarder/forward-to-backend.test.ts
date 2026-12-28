import { createServer, type IncomingMessage, type RequestListener, type Server } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { API_CONTRACT, CONTRACT_HEADER, readLinkProblem } from "@wayfinder/shared";
import { createForwarder } from "./forward-to-backend";

const servers: Server[] = [];

const startBackend = async (listener: RequestListener): Promise<string> => {
  const server = createServer(listener).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

const readAll = async (request: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

const forwarderTo = (backendUrl: string, idleTimeoutMs = 5_000) =>
  createForwarder({ backendUrl, idleTimeoutMs, signCaller: async () => ({}), forwardsInternalRoutes: false });

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

describe("createForwarder", () => {
  it("passes on the method, path, query and body, and returns the backend's answer", async () => {
    const backendUrl = await startBackend(async (request, response) => {
      const body = await readAll(request);
      response.writeHead(201, { "content-type": "text/plain" });
      response.end(`${request.method} ${request.url} ${body.toString()}`);
    });

    const response = await forwarderTo(backendUrl)(
      new Request("http://ui.example/api/flows/a%2Fb?q=1%202", { method: "PUT", body: "hello" }),
    );

    expect(response.status).toBe(201);
    expect(await response.text()).toBe("PUT /api/flows/a%2Fb?q=1%202 hello");
  });

  it("delivers a body larger than Next's 10 MB middleware limit byte for byte", async () => {
    const sent = Buffer.alloc(26 * 1024 * 1024, 7);
    let received: Buffer | undefined;
    const backendUrl = await startBackend(async (request, response) => {
      received = await readAll(request);
      response.end();
    });

    await forwarderTo(backendUrl)(new Request("http://ui.example/api/upload", { method: "POST", body: sent }));

    expect(received?.equals(sent)).toBe(true);
  });

  it("hands over each chunk as the backend writes it", async () => {
    let finish = () => {};
    const backendUrl = await startBackend((_request, response) => {
      response.write("first");
      finish = () => response.end("second");
    });

    const response = await forwarderTo(backendUrl)(new Request("http://ui.example/api/stream"));
    const reader = response.body!.getReader();
    const first = await reader.read();

    expect(new TextDecoder().decode(first.value)).toBe("first");
    finish();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("second");
  });

  it("returns redirects and every cookie untouched instead of following them", async () => {
    const backendUrl = await startBackend((_request, response) => {
      response.writeHead(302, { location: "https://app.example/chats", "set-cookie": ["a=1; Path=/", "b=2; Path=/"] });
      response.end();
    });

    const response = await forwarderTo(backendUrl)(new Request("http://ui.example/api/auth/cert"));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://app.example/chats");
    expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
  });

  it("leaves a compressed body compressed, so its encoding header stays true", async () => {
    const compressed = gzipSync("hello");
    const backendUrl = await startBackend((_request, response) => {
      response.writeHead(200, { "content-encoding": "gzip" });
      response.end(compressed);
    });

    const response = await forwarderTo(backendUrl)(new Request("http://ui.example/api/x"));

    expect(Buffer.from(await response.arrayBuffer()).equals(compressed)).toBe(true);
  });

  it("answers a status that carries no body", async () => {
    const backendUrl = await startBackend((_request, response) => response.writeHead(204).end());

    const response = await forwarderTo(backendUrl)(new Request("http://ui.example/api/x", { method: "DELETE" }));

    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it("identifies itself, seals the visitor's address and drops connection headers", async () => {
    let seen: IncomingMessage["headers"] = {};
    const backendUrl = await startBackend((request, response) => {
      seen = request.headers;
      response.end();
    });
    const forward = createForwarder({
      backendUrl,
      idleTimeoutMs: 5_000,
      signCaller: async (method, path) => ({ "x-caller": `ui ${method} ${path}` }),
      forwardsInternalRoutes: false,
    });

    await forward(
      new Request("http://ui.example/api/x", {
        headers: { "x-forwarded-for": "203.0.113.7", "x-caller": "forged", te: "trailers", cookie: "s=1" },
      }),
    );

    expect(seen["x-caller"]).toBe("ui GET /api/x");
    expect(seen["x-wayfinder-visitor-x-forwarded-for"]).toBe("203.0.113.7");
    expect(seen["x-forwarded-for"]).toBeUndefined();
    expect(seen.te).toBeUndefined();
    expect(seen.cookie).toBe("s=1");
    expect(seen.host).toBe(new URL(backendUrl).host);
  });

  it("closes the backend request when the browser goes away", async () => {
    let reportClosed = () => {};
    const closed = new Promise<void>((resolve) => {
      reportClosed = resolve;
    });
    const backendUrl = await startBackend((request, response) => {
      response.write("open");
      request.on("close", () => reportClosed());
    });
    const browser = new AbortController();

    const response = await forwarderTo(backendUrl)(
      new Request("http://ui.example/api/events", { signal: browser.signal }),
    );
    await response.body!.getReader().read();
    browser.abort();

    await closed;
  });

  it("asks a tab from an older contract to refresh, without calling the backend", async () => {
    let calls = 0;
    const forward = forwarderTo(
      await startBackend((_request, response) => {
        calls += 1;
        response.end();
      }),
    );
    const from = (contract: number) =>
      new Request("http://ui.example/api/x", { headers: { [CONTRACT_HEADER]: String(contract) } });

    const outdated = await forward(from(API_CONTRACT + 1));

    expect(readLinkProblem(outdated.headers)).toEqual({ kind: "browser-outdated" });
    expect(calls).toBe(0);
    expect((await forward(from(API_CONTRACT))).status).toBe(200);
  });

  it.each(["/api/internal/scheduler/tick", "/api/INTERNAL/scheduler/tick", "/api/%69nternal/scheduler/tick", "/api//internal/x"])(
    "keeps %s from the outside in a split deployment",
    async (path) => {
      let isCalled = false;
      const backendUrl = await startBackend((_request, response) => {
        isCalled = true;
        response.end();
      });

      const response = await forwarderTo(backendUrl)(new Request(`http://ui.example${path}`, { method: "POST" }));

      expect(response.status).toBe(404);
      expect(isCalled).toBe(false);
    },
  );

  it("passes internal addresses on in a combined deployment, where the scheduler calls the UI", async () => {
    const backendUrl = await startBackend((_request, response) => response.end("ticked"));
    const forward = createForwarder({
      backendUrl,
      idleTimeoutMs: 5_000,
      signCaller: async () => ({}),
      forwardsInternalRoutes: true,
    });

    const response = await forward(new Request("http://ui.example/api/internal/scheduler/tick", { method: "POST" }));

    expect(await response.text()).toBe("ticked");
  });

  it("answers 502 when the backend cannot be reached", async () => {
    const response = await forwarderTo("http://127.0.0.1:1")(new Request("http://ui.example/api/x"));

    expect(response.status).toBe(502);
    expect(readLinkProblem(response.headers)).toEqual({ kind: "backend-unavailable" });
  });

  it("answers 504 when the backend stays silent past the idle limit", async () => {
    const backendUrl = await startBackend(() => {});

    const response = await forwarderTo(backendUrl, 50)(new Request("http://ui.example/api/x"));

    expect(response.status).toBe(504);
    expect(readLinkProblem(response.headers)).toEqual({ kind: "backend-timeout" });
  });

  it("does not let the idle limit end a stream that keeps sending", async () => {
    const backendUrl = await startBackend((_request, response) => {
      let sent = 0;
      const timer = setInterval(() => {
        sent += 1;
        response.write(".");
        if (sent < 8) return;
        clearInterval(timer);
        response.end();
      }, 50);
    });

    const response = await forwarderTo(backendUrl, 150)(new Request("http://ui.example/api/x"));

    expect(await response.text()).toBe("........");
  });

  it("fails the body, not the process, when the backend dies mid-stream", async () => {
    const backendUrl = await startBackend((_request, response) => {
      response.write("partial");
      setTimeout(() => response.destroy(), 20);
    });

    const response = await forwarderTo(backendUrl)(new Request("http://ui.example/api/x"));

    await expect(response.text()).rejects.toThrow();
  });
});
