import { createHash } from "node:crypto";
import express, { type Request as ExpressRequest } from "express";
import { NextRequest } from "next/server";
import { toExpressHandler, type WebHandler } from "../src/http/web-handler";
import { getContainer } from "../../web/src/lib/container";
import { getScriptedLanguageModel } from "../../web/src/lib/scripted-llm";
import * as authAll from "../../web/src/app/api/auth/[...all]/route";
import * as authCert from "../../web/src/app/api/auth/cert/route";
import * as testSession from "../../web/src/app/api/auth/test-session/route";
import * as chatStream from "../../web/src/app/api/chat/[sessionId]/stream/route";
import * as chatUploads from "../../web/src/app/api/chat/[sessionId]/uploads/route";
import * as sessionEvents from "../../web/src/app/api/sessions/[sessionId]/events/route";
import * as testScript from "../../web/src/app/api/test/ai-script/route";
import * as testSeed from "../../web/src/app/api/test/seed/route";
import * as trpc from "../../web/src/app/api/trpc/[trpc]/route";

const publicOrigin = process.env.BETTER_AUTH_URL!;
const callerSecret = process.env.PROOF_CALLER_SECRET!;
const container = getContainer();
const counters = { eventSubscriptions: 0, routeErrors: 0 };

// The scripted model answers at once. Slowed to a pace at which "arrives as it is
// produced" and "the tab closed mid-turn" can be told apart from their opposites.
const model = getScriptedLanguageModel()!;
const streamObject = model.streamObject.bind(model);
model.streamObject = (async (input: Parameters<typeof streamObject>[0]) => {
  const result = await streamObject(input);
  if (result.error) return result;
  const partials = result.data.partialObjectStream;
  const paced = (async function* () {
    for await (const partial of partials) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      yield partial;
    }
  })();
  return { ...result, data: { ...result.data, partialObjectStream: paced } };
}) as typeof model.streamObject;

const bus = container.services.sessionEvents;
const subscribe = bus.subscribe.bind(bus);
bus.subscribe = async (sessionId, handler) => {
  const result = await subscribe(sessionId, handler);
  if (result.error) return result;
  counters.eventSubscriptions += 1;
  const unsubscribe = result.data;
  return {
    data: async () => {
      counters.eventSubscriptions -= 1;
      await unsubscribe();
    },
  };
};

const isTrustedCaller = (request: ExpressRequest) => request.get("x-proof-caller") === callerSecret;
const mount = (handler: unknown) =>
  toExpressHandler((request, context) => (handler as WebHandler)(new NextRequest(request), context), {
    publicOrigin,
    isTrustedCaller,
    onError: (error, request) => {
      counters.routeErrors += 1;
      console.error(`[proof] ${request.method} ${request.path}`, error);
    },
  });

const streamFor = (request: Request): Response => {
  const query = new URL(request.url).searchParams;
  const chunks = Number(query.get("chunks"));
  const everyMs = Number(query.get("everyMs"));
  const body = async function* () {
    for (let sent = 0; sent < chunks; sent += 1) {
      if (sent > 0) await new Promise((resolve) => setTimeout(resolve, everyMs));
      yield new TextEncoder().encode(`${Date.now()}\n`);
    }
  };
  return new Response(ReadableStream.from(body()) as ReadableStream<Uint8Array>);
};

const app = express();
const post = (path: string | RegExp, handler: unknown) => app.post(path, mount(handler));
const get = (path: string | RegExp, handler: unknown) => app.get(path, mount(handler));

post("/api/test/seed", testSeed.POST);
post("/api/test/ai-script", testScript.POST);
post("/api/auth/test-session", testSession.POST);
get("/api/auth/cert", authCert.GET);
post("/api/auth/cert", authCert.POST);
get(/^\/api\/auth\/.+/, authAll.GET);
post(/^\/api\/auth\/.+/, authAll.POST);
post("/api/chat/:sessionId/stream", chatStream.POST);
post("/api/chat/:sessionId/uploads", chatUploads.POST);
get("/api/sessions/:sessionId/events", sessionEvents.GET);
get("/api/trpc/:trpc", trpc.GET);
post("/api/trpc/:trpc", trpc.POST);

get("/api/proof/stream", streamFor);
get("/api/proof/slow-answer", async (request: Request) => {
  await new Promise((resolve) => setTimeout(resolve, Number(new URL(request.url).searchParams.get("ms"))));
  return Response.json({ ok: true });
});
get("/api/proof/state", () =>
  Response.json({ pid: process.pid, rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024), ...counters }),
);
post("/api/proof/hash", async (request: Request) => {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    hash.update(chunk);
    bytes += chunk.byteLength;
  }
  return Response.json({ bytes, sha256: hash.digest("hex") });
});

const server = app.listen(Number(process.env.PROOF_BACKEND_PORT), "127.0.0.1", () => console.log("[proof] ready"));
server.keepAliveTimeout = 65_000;
