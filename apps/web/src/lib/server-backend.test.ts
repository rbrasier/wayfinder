import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { initTRPC } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { linkProblemResponse, UI_CALLER_HEADER } from "@wayfinder/shared";
import superjson from "superjson";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { createServerBackend } = await import("./server-backend");
const { linkProblemOf } = await import("./link-problem-error");

const { router, procedure } = initTRPC.create({ transformer: superjson });
const backendRouter = router({
  user: router({ me: procedure.query(() => ({ userId: "simulated" })) }),
  flow: router({ getCanvas: procedure.input((input) => input).query(({ input }) => ({ echoed: input })) }),
});

const answerQueries = (path: string): Promise<Response> =>
  fetchRequestHandler({
    endpoint: "/api/trpc",
    router: backendRouter,
    req: new Request(`http://backend${path}`, { headers: { "trpc-accept": "application/jsonl" } }),
  });

const seen: { path: string; headers: IncomingHttpHeaders }[] = [];
let answer: (path: string) => Response | Promise<Response>;
let server: Server;
let backendUrl: string;

const respond = async (path: string, response: ServerResponse): Promise<void> => {
  const given = await answer(path);
  response.writeHead(given.status, Object.fromEntries(given.headers));
  response.end(await given.text());
};

beforeAll(async () => {
  server = createServer((request, response) => {
    seen.push({ path: request.url ?? "", headers: request.headers });
    void respond(request.url ?? "", response);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  backendUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server.close());

beforeEach(() => {
  seen.length = 0;
  answer = answerQueries;
});

const signCaller = async (method: string, path: string) => ({ [UI_CALLER_HEADER]: `${method} ${path}` });

describe("the backend, called from a server component", () => {
  it("is told who is asking, including whom an admin is viewing as", async () => {
    const cookie = "ga=1; better-auth.session_token=admin.sig; wf.impersonation=target.sig";
    const { client } = createServerBackend({ backendUrl, signCaller }, cookie);

    await expect(client.user.me.query()).resolves.toEqual({ userId: "simulated" });
    expect(seen[0]?.headers.cookie).toBe("better-auth.session_token=admin.sig; wf.impersonation=target.sig");
  });

  it("receives a signature for exactly the address called", async () => {
    await createServerBackend({ backendUrl, signCaller }, null).client.user.me.query();

    expect(seen[0]?.headers[UI_CALLER_HEADER]).toBe(`GET ${seen[0]?.path}`);
    expect(seen[0]?.headers.cookie).toBeUndefined();
  });

  it("answers a prefetch by its path", async () => {
    const { caller } = createServerBackend({ backendUrl, signCaller }, null);

    await expect(caller.flow.getCanvas({ flowId: "f1" })).resolves.toEqual({ echoed: { flowId: "f1" } });
  });

  it("reports a version mismatch as one, not as a failed query", async () => {
    answer = () => linkProblemResponse({ kind: "contract-mismatch", uiContract: 1, backendContract: 2 });
    const error = await createServerBackend({ backendUrl, signCaller }, null).client.user.me.query().catch((e) => e);

    expect(linkProblemOf(error)).toEqual({ kind: "contract-mismatch", uiContract: 1, backendContract: 2 });
  });

  it("reports a backend that is not there", async () => {
    const nowhere = { backendUrl: "http://127.0.0.1:1", signCaller };
    const error = await createServerBackend(nowhere, null).client.user.me.query().catch((e) => e);

    expect(linkProblemOf(error)).toEqual({ kind: "backend-unavailable" });
  });
});
