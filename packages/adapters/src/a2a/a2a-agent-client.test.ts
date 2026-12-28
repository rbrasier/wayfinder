import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Role, TaskState, type AgentCard, type Message, type Part, type Task } from "@a2a-js/sdk";
import {
  AgentEvent,
  DefaultRequestHandler,
  InMemoryTaskStore,
  JsonRpcTransportHandler,
  ServerCallContext,
  UnauthenticatedUser,
  type AgentExecutor,
} from "@a2a-js/sdk/server";
import { ok, type RemoteAgent, type RemoteAgentCallContext } from "@wayfinder/domain";
import { afterEach, describe, expect, it } from "vitest";
import { A2aAgentClient } from "./a2a-agent-client";

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

const readBody = async (request: IncomingMessage): Promise<Record<string, unknown>> => {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  return JSON.parse(body) as Record<string, unknown>;
};

const listen = async (handle: (request: IncomingMessage, response: ServerResponse, origin: string) => Promise<void>) => {
  let origin = "";
  const server = createServer((request, response) => {
    handle(request, response, origin).catch((cause: unknown) => {
      response.statusCode = 500;
      response.end(String(cause));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return origin;
};

const sendJson = (response: ServerResponse, body: unknown) => {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(body));
};

const agentAt = (origin: string, overrides: Partial<RemoteAgent> = {}): RemoteAgent => ({
  id: "agent-1",
  label: "Fraud check",
  cardUrl: `${origin}/card.json`,
  description: null,
  classification: "external",
  status: "active",
  requestTimeoutMs: 5_000,
  hasCredential: true,
  customHeaderNames: [],
  oauth: null,
  createdByUserId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const context: RemoteAgentCallContext = {
  actorId: "user-1",
  sessionId: "session-1",
  flowId: "flow-1",
  nodeId: "node-1",
  agentTaskId: "task-1",
};
const first = { messageId: "message-1", text: "Check Acme", data: { customer: "Acme" }, taskId: null, contextId: null };

const client = () =>
  new A2aAgentClient({
    get: async () => ok({ bearerToken: "secret", headers: { "X-Tenant": "risk" }, oauthClientSecret: null }),
    set: async () => ok(undefined),
  });

const textPart = (value: string): Part => ({ content: { $case: "text", value }, metadata: undefined, filename: "", mediaType: "" });
const dataPart = (value: unknown): Part => ({ content: { $case: "data", value }, metadata: undefined, filename: "", mediaType: "" });
const agentMessage = (parts: Part[], taskId = "", contextId = ""): Message => ({
  messageId: crypto.randomUUID(), contextId, taskId, role: Role.ROLE_AGENT, parts, metadata: undefined, extensions: [], referenceTaskIds: [],
});

// A protocol 1.0 agent built with the SDK's own server.
const startSdkAgent = async (executor: AgentExecutor, cardOrigin?: string) => {
  const seenHeaders: IncomingMessage["headers"][] = [];
  const card = (origin: string): AgentCard => ({
    name: "Fraud agent",
    description: "Scores fraud risk",
    supportedInterfaces: [{ url: `${cardOrigin ?? origin}/rpc`, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "1.0" }],
    provider: undefined,
    version: "1",
    capabilities: { streaming: false, pushNotifications: false, extensions: [], extendedAgentCard: false },
    securitySchemes: {},
    securityRequirements: [],
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["application/json"],
    skills: [{ id: "fraud", name: "Fraud score", description: "Scores a customer", tags: [], examples: [], inputModes: [], outputModes: [], securityRequirements: [] }],
    signatures: [],
  });
  let handler: JsonRpcTransportHandler | null = null;
  const origin = await listen(async (request, response, self) => {
    seenHeaders.push(request.headers);
    if (request.url === "/card.json") return sendJson(response, card(self));
    handler ??= new JsonRpcTransportHandler(new DefaultRequestHandler(card(self), new InMemoryTaskStore(), executor));
    const callContext = new ServerCallContext({ requestedVersion: "1.0", user: new UnauthenticatedUser() } as never);
    sendJson(response, await handler.handle(await readBody(request), callContext));
  });
  return { origin, seenHeaders };
};

const task = (id: string, contextId: string, state: TaskState, message?: Message, artifactParts: Part[] = []): Task => ({
  id,
  contextId,
  status: { state, message, timestamp: undefined },
  artifacts: artifactParts.length > 0
    ? [{ artifactId: "a", name: "", description: "", parts: artifactParts, metadata: undefined, extensions: [] }]
    : [],
  history: [],
  metadata: undefined,
});

const respondingWith = (build: (taskId: string, contextId: string, text: string) => Task): AgentExecutor => ({
  execute: async (request, bus) => {
    const content = request.userMessage.parts[0]?.content;
    bus.publish(AgentEvent.task(build(request.taskId, request.contextId, content?.$case === "text" ? content.value : "")));
    bus.finished();
  },
  cancelTask: async (taskId, bus) => {
    bus.publish(AgentEvent.task(task(taskId, "", TaskState.TASK_STATE_CANCELED)));
    bus.finished();
  },
});

describe("A2aAgentClient — protocol 1.0", () => {
  it("describes the agent and signs in to every request", async () => {
    const { origin, seenHeaders } = await startSdkAgent(respondingWith((id, ctx) => task(id, ctx, TaskState.TASK_STATE_COMPLETED)));

    const described = await client().describe(agentAt(origin));

    expect(described.data).toEqual({
      name: "Fraud agent",
      description: "Scores fraud risk",
      skills: [{ name: "Fraud score", description: "Scores a customer" }],
    });
    expect(seenHeaders[0]).toMatchObject({ authorization: "Bearer secret", "x-tenant": "risk" });
  });

  it("returns a finished task's artifacts and closing message", async () => {
    const { origin } = await startSdkAgent(
      respondingWith((id, ctx) =>
        task(id, ctx, TaskState.TASK_STATE_COMPLETED, agentMessage([textPart("Done")], id, ctx), [dataPart({ score: 82 })]),
      ),
    );

    const sent = await client().sendMessage(agentAt(origin), first, context);

    expect(sent.data).toMatchObject({
      status: "completed",
      statusText: "Done",
      answer: [
        { kind: "data", data: { score: 82 }, source: "artifact" },
        { kind: "text", text: "Done", source: "message" },
      ],
    });
  });

  it("carries a question back, and the reply on under the same task", async () => {
    const { origin } = await startSdkAgent(
      respondingWith((id, ctx, text) =>
        text === "GB"
          ? task(id, ctx, TaskState.TASK_STATE_COMPLETED, undefined, [dataPart({ score: 5 })])
          : task(id, ctx, TaskState.TASK_STATE_INPUT_REQUIRED, agentMessage([textPart("Which country?")], id, ctx)),
      ),
    );
    const agent = agentAt(origin);

    const asked = await client().sendMessage(agent, first, context);
    expect(asked.data).toMatchObject({ status: "needs_reply", statusText: "Which country?", answer: [] });

    const answered = await client().sendMessage(
      agent,
      { messageId: "message-2", text: "GB", data: null, taskId: asked.data!.taskId, contextId: asked.data!.contextId },
      context,
    );
    expect(answered.data).toMatchObject({ status: "completed", taskId: asked.data!.taskId });

    const polled = await client().getTask(agent, asked.data!.taskId!);
    expect(polled.data?.answer).toEqual([{ kind: "data", data: { score: 5 }, source: "artifact" }]);
  });

  it("treats a refusal, a sign-in request and a failure as failed, saying why", async () => {
    for (const [state, expected] of [
      [TaskState.TASK_STATE_REJECTED, "declined"],
      [TaskState.TASK_STATE_AUTH_REQUIRED, "sign-in"],
      [TaskState.TASK_STATE_FAILED, "could not finish"],
    ] as const) {
      const { origin } = await startSdkAgent(respondingWith((id, ctx) => task(id, ctx, state)));

      const sent = await client().sendMessage(agentAt(origin), first, context);

      expect(sent.data).toMatchObject({ status: "failed" });
      expect(sent.data?.statusText).toContain(expected);
    }
  });

  it("refuses an Agent Card that points to another address, without calling it", async () => {
    const { origin, seenHeaders } = await startSdkAgent(
      respondingWith((id, ctx) => task(id, ctx, TaskState.TASK_STATE_COMPLETED)),
      "http://elsewhere.invalid",
    );

    const sent = await client().sendMessage(agentAt(origin), first, context);

    expect(sent.error?.message).toContain("different address");
    expect(seenHeaders).toHaveLength(1);
  });

  it("gives up after the agent's own time limit", async () => {
    const origin = await listen(async () => new Promise<void>(() => undefined));

    const described = await client().describe(agentAt(origin, { requestTimeoutMs: 1_000 }));

    expect(described.error?.message).toContain("within 1 seconds");
    servers.at(-1)?.closeAllConnections();
  });
});

// Hand-written to the 0.3 wire format, so the client is also checked against
// something the SDK did not produce.
describe("A2aAgentClient — protocol 0.3", () => {
  it("sends, reads and polls", async () => {
    const received: Record<string, unknown>[] = [];
    const completed = {
      kind: "task",
      id: "old-1",
      contextId: "ctx-1",
      status: { state: "completed" },
      artifacts: [{ artifactId: "a", parts: [{ kind: "data", data: { score: 7 } }] }],
    };
    const origin = await listen(async (request, response, self) => {
      if (request.url === "/card.json") {
        return sendJson(response, {
          name: "Old agent", description: "", url: `${self}/rpc`, preferredTransport: "JSONRPC", protocolVersion: "0.3.0",
          version: "1", capabilities: {}, defaultInputModes: ["text"], defaultOutputModes: ["text"], skills: [],
        });
      }
      const body = await readBody(request);
      received.push(body);
      const result = body.method === "message/send" ? { ...completed, status: { state: "working" }, artifacts: [] } : completed;
      sendJson(response, { jsonrpc: "2.0", id: body.id, result });
    });

    const sent = await client().sendMessage(agentAt(origin), first, context);
    const polled = await client().getTask(agentAt(origin), "old-1");

    expect(received.map((body) => body.method)).toEqual(["message/send", "tasks/get"]);
    expect(sent.data).toMatchObject({ status: "working", taskId: "old-1", contextId: "ctx-1" });
    expect(polled.data).toMatchObject({
      status: "completed",
      answer: [{ kind: "data", data: { score: 7 }, source: "artifact" }],
    });
  });
});
