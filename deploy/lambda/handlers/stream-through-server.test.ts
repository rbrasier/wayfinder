import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough } from "node:stream";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { afterEach, describe, expect, it } from "vitest";
import { streamThroughServer, type ResponseHead } from "./stream-through-server.js";

const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

const listen = async (listener: RequestListener): Promise<number> => {
  const server = createServer(listener).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
};

const eventFor = (overrides: Partial<APIGatewayProxyEventV2>): APIGatewayProxyEventV2 =>
  ({
    rawPath: "/api/trpc/user.viewer",
    rawQueryString: "",
    headers: {},
    requestContext: { http: { method: "GET" } },
    isBase64Encoded: false,
    ...overrides,
  }) as APIGatewayProxyEventV2;

const capture = () => {
  const body = new PassThrough();
  const captured: { head?: ResponseHead } = {};
  const open = (head: ResponseHead) => {
    captured.head = head;
    return body;
  };
  return { body, captured, open };
};

describe("streamThroughServer", () => {
  it("passes on the request exactly as it was signed, with its cookies and binary body", async () => {
    let received = "";
    const port = await listen(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      received = `${request.method} ${request.url} ${request.headers.cookie} ${Buffer.concat(chunks).toString("hex")}`;
      response.end();
    });
    const { body, open } = capture();

    await streamThroughServer(
      port,
      eventFor({
        rawPath: "/api/flows/a%2Fb",
        rawQueryString: "q=1%202",
        cookies: ["a=1", "b=2"],
        requestContext: { http: { method: "POST" } } as APIGatewayProxyEventV2["requestContext"],
        body: Buffer.from([0, 255]).toString("base64"),
        isBase64Encoded: true,
      }),
      open,
    );
    body.resume();

    expect(received).toBe("POST /api/flows/a%2Fb?q=1%202 a=1; b=2 00ff");
  });

  it("hands over each part of the answer as it is written", async () => {
    let finish = () => {};
    const port = await listen((_request, response) => {
      response.write("first");
      finish = () => response.end("second");
    });
    const { body, open } = capture();

    const done = streamThroughServer(port, eventFor({}), open);
    const [first] = await once(body, "data");

    expect(String(first)).toBe("first");
    finish();
    body.resume();
    await done;
  });

  it("returns the status and every cookie, without headers that describe the inner connection", async () => {
    const port = await listen((_request, response) => {
      response.writeHead(302, { location: "/chats", "set-cookie": ["a=1", "b=2"], connection: "keep-alive" });
      response.end();
    });
    const { body, captured, open } = capture();

    await streamThroughServer(port, eventFor({}), open);
    body.resume();

    expect(captured.head).toMatchObject({ statusCode: 302, cookies: ["a=1", "b=2"], headers: { location: "/chats" } });
    expect(Object.keys(captured.head?.headers ?? {})).not.toContain("connection");
    expect(Object.keys(captured.head?.headers ?? {})).not.toContain("transfer-encoding");
  });
});
