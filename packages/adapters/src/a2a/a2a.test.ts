import { describe, expect, it, vi } from "vitest";
import type { A2aConfig, A2aTaskHandle, NodeExecutionInput } from "@wayfinder/domain";
import { A2aAgentCards, A2aAgentDirectory, A2aNodeExecutor, A2aTaskClient } from "./a2a-client";
import { parseAgentCard } from "./a2a-protocol";

const CARD_V1 = "https://agents.example.com/stock/.well-known/agent-card.json";
const CARD_V03 = "https://legacy.example.com/.well-known/agent-card.json";

const cardV1 = {
  name: "Stock check",
  description: "Says whether an item is in stock.",
  supportedInterfaces: [
    { url: "https://agents.example.com/stock/grpc", protocolBinding: "GRPC", protocolVersion: "1.0" },
    { url: "https://agents.example.com/stock/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" },
  ],
  skills: [{ id: "lookup", name: "Look up", description: "Looks an item up." }],
};
const cardV03 = {
  name: "Legacy agent",
  description: "",
  url: "https://legacy.example.com/a2a",
  preferredTransport: "JSONRPC",
  protocolVersion: "0.3.0",
  skills: [],
};

const config: A2aConfig = { agentCardUrls: [CARD_V1, CARD_V03], authToken: "token-1" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Serves the two cards, and hands JSON-RPC calls to `rpc`.
const fakeFetch = (rpc: (url: string, body: { method: string; params: Record<string, unknown> }) => unknown, cards = { [CARD_V1]: cardV1, [CARD_V03]: cardV03 } as Record<string, unknown>) =>
  vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (cards[url]) return json(cards[url]);
    const body = JSON.parse(String(init?.body ?? "{}"));
    return json({ jsonrpc: "2.0", id: body.id, ...(rpc(url, body) as object) });
  });

const stepInput = (agentId: string): NodeExecutionInput => ({
  nodeId: "node-1",
  sessionId: "sess-1",
  userId: "user-1",
  userRole: "user",
  flowId: "flow-1",
  flowSlug: "orders",
  sessionTitle: "",
  instruction: "Check whether the item is in stock.",
  correlationId: "corr-1",
  webhookUrl: "",
  fields: { sku: "A-100" },
  responseFields: [{ key: "in_stock", label: "In stock", type: "yesno", optional: false, raw: "" }],
  agentId,
  deadlineSeconds: 60,
});

describe("parseAgentCard", () => {
  it("picks the JSON-RPC interface of a 1.0 card and the main url of a 0.3 card", () => {
    expect(parseAgentCard(cardV1)?.jsonRpc).toEqual({ endpoint: "https://agents.example.com/stock/a2a", protocolVersion: "1.0" });
    expect(parseAgentCard(cardV03)?.jsonRpc).toEqual({ endpoint: "https://legacy.example.com/a2a", protocolVersion: "0.3" });
  });

  it("finds no interface on a card that offers only other bindings", () => {
    expect(parseAgentCard({ name: "x", supportedInterfaces: [{ url: "https://a/x", protocolBinding: "GRPC", protocolVersion: "1.0" }] })?.jsonRpc).toBeNull();
  });
});

describe("A2aAgentDirectory", () => {
  it("lists each readable card by its name, keyed by the card URL", async () => {
    const cards = new A2aAgentCards(config, fakeFetch(() => ({}), { [CARD_V1]: cardV1 }) as unknown as typeof fetch);
    const listed = await new A2aAgentDirectory(cards).listAgents();

    expect(listed.data).toEqual([
      { id: CARD_V1, displayName: "Stock check", description: "Says whether an item is in stock.", skills: [{ id: "lookup", name: "Look up", description: "Looks an item up." }] },
    ]);
  });

  it("is empty and unconfigured with no cards listed", async () => {
    const directory = new A2aAgentDirectory(new A2aAgentCards(null));
    expect(directory.isConfigured()).toBe(false);
    expect((await directory.listAgents()).data).toEqual([]);
  });
});

describe("A2aNodeExecutor", () => {
  const now = () => new Date("2026-01-01T00:00:00.000Z");

  it("sends a 1.0 SendMessage that returns at once, and hands back the task to poll", async () => {
    const fetchFn = fakeFetch(() => ({ result: { task: { id: "task-1", status: { state: "TASK_STATE_SUBMITTED" } } } }));
    const executed = await new A2aNodeExecutor(new A2aAgentCards(config, fetchFn as unknown as typeof fetch), now).execute(stepInput(CARD_V1));

    expect(executed.data).toEqual({
      status: "pending",
      data: {},
      a2aTask: { endpoint: "https://agents.example.com/stock/a2a", protocolVersion: "1.0", taskId: "task-1", deadlineAt: "2026-01-01T00:01:00.000Z" },
    });
    const [url, init] = fetchFn.mock.calls[1]!;
    expect(url).toBe("https://agents.example.com/stock/a2a");
    const headers = init!.headers as Record<string, string>;
    expect(headers["A2A-Version"]).toBe("1.0");
    expect(headers.Authorization).toBe("Bearer token-1");
    const body = JSON.parse(String(init!.body));
    expect(body.method).toBe("SendMessage");
    expect(body.params.configuration).toEqual({ returnImmediately: true });
    expect(body.params.message.role).toBe("ROLE_USER");
    expect(body.params.message.messageId).toBe("corr-1");
    expect(body.params.message.parts[0]).toEqual({ text: "Check whether the item is in stock." });
    expect(body.params.message.parts[1].data.input).toEqual({ sku: "A-100" });
    expect(body.params.message.parts[1].data.responseFields[0].key).toBe("in_stock");
  });

  it("speaks 0.3 (message/send, kind-tagged parts, blocking off) to a 0.3 agent", async () => {
    const fetchFn = fakeFetch(() => ({ result: { kind: "task", id: "task-2", status: { state: "working" } } }));
    const executed = await new A2aNodeExecutor(new A2aAgentCards(config, fetchFn as unknown as typeof fetch), now).execute(stepInput(CARD_V03));

    expect(executed.data?.a2aTask?.protocolVersion).toBe("0.3");
    const body = JSON.parse(String(fetchFn.mock.calls[1]![1]!.body));
    expect(body.method).toBe("message/send");
    expect(body.params.configuration).toEqual({ blocking: false });
    expect(body.params.message.parts.map((part: { kind: string }) => part.kind)).toEqual(["text", "data"]);
  });

  it("completes at once when the agent answers with a message", async () => {
    const fetchFn = fakeFetch(() => ({ result: { message: { role: "ROLE_AGENT", parts: [{ data: { in_stock: "Yes" } }, { text: "Two left." }] } } }));
    const executed = await new A2aNodeExecutor(new A2aAgentCards(config, fetchFn as unknown as typeof fetch), now).execute(stepInput(CARD_V1));

    expect(executed.data).toEqual({ status: "completed", data: { in_stock: "Yes" }, message: "Two left." });
  });

  it("refuses an agent that is not listed, and one whose endpoint is on another origin", async () => {
    const elsewhere = { ...cardV1, supportedInterfaces: [{ url: "https://other.example.net/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" }] };
    const fetchFn = fakeFetch(() => ({}), { [CARD_V1]: elsewhere });
    const executor = new A2aNodeExecutor(new A2aAgentCards(config, fetchFn as unknown as typeof fetch), now);

    expect((await executor.execute(stepInput("https://unlisted.example.com/card.json"))).error?.code).toBe("VALIDATION_FAILED");
    expect((await executor.execute(stepInput(CARD_V1))).error?.message).toMatch(/different origin/);
    expect(fetchFn.mock.calls.every(([url]) => String(url) !== "https://other.example.net/a2a")).toBe(true);
  });
});

describe("A2aTaskClient", () => {
  const handle: A2aTaskHandle = {
    endpoint: "https://agents.example.com/stock/a2a",
    protocolVersion: "1.0",
    taskId: "task-1",
    deadlineAt: "2026-01-01T00:01:00.000Z",
  };
  const clientAnswering = (rpc: Parameters<typeof fakeFetch>[0]) => {
    const fetchFn = fakeFetch(rpc);
    return { fetchFn, client: new A2aTaskClient(new A2aAgentCards(config, fetchFn as unknown as typeof fetch)) };
  };

  it("reads a completed task's artifacts as the step's fields and words", async () => {
    const { client, fetchFn } = clientAnswering(() => ({
      result: {
        id: "task-1",
        status: { state: "TASK_STATE_COMPLETED" },
        artifacts: [{ artifactId: "a1", parts: [{ data: { in_stock: "No" } }, { text: "Back next week." }] }],
      },
    }));

    expect((await client.getTask(handle)).data).toEqual({ status: "completed", data: { in_stock: "No" }, message: "Back next week." });
    expect(JSON.parse(String(fetchFn.mock.calls[0]![1]!.body))).toMatchObject({ method: "GetTask", params: { id: "task-1" } });
  });

  it("reports a running task as running, and a 0.3 failed task with its status message", async () => {
    const running = clientAnswering(() => ({ result: { id: "task-1", status: { state: "TASK_STATE_WORKING" } } }));
    expect((await running.client.getTask(handle)).data).toEqual({ status: "running" });

    const failed = clientAnswering(() => ({
      result: { kind: "task", id: "task-1", status: { state: "failed", message: { kind: "message", parts: [{ kind: "text", text: "Catalogue offline." }] } } },
    }));
    expect((await failed.client.getTask({ ...handle, protocolVersion: "0.3" })).data).toEqual({ status: "failed", data: {}, message: "Catalogue offline." });
    expect(JSON.parse(String(failed.fetchFn.mock.calls[0]![1]!.body)).method).toBe("tasks/get");
  });

  it("fails a task that wants input, or that the agent no longer has", async () => {
    const asking = clientAnswering(() => ({ result: { id: "task-1", status: { state: "TASK_STATE_INPUT_REQUIRED" } } }));
    expect((await asking.client.getTask(handle)).data?.status).toBe("failed");

    const gone = clientAnswering(() => ({ error: { code: -32001, message: "Task not found" } }));
    expect((await gone.client.getTask(handle)).data).toEqual({ status: "failed", data: {}, message: "the agent no longer has this task" });
  });

  it("keeps a task pending when the agent cannot be reached", async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error("connect ECONNREFUSED");
    });
    const client = new A2aTaskClient(new A2aAgentCards(config, fetchFn as unknown as typeof fetch));
    expect((await client.getTask(handle)).error?.code).toBe("INFRA_FAILURE");
  });

  it("never sends the token to an endpoint off the listed origins", async () => {
    const { client, fetchFn } = clientAnswering(() => ({ result: {} }));
    const outcome = await client.getTask({ ...handle, endpoint: "https://other.example.net/a2a" });

    expect(outcome.data?.status).toBe("failed");
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("A2aAgentCards redirects", () => {
  it("refuses to follow a redirect, so the token can only ever reach a listed origin", async () => {
    const fetchFn = fakeFetch(() => ({ result: { task: { id: "task-1", status: { state: "TASK_STATE_SUBMITTED" } } } }));
    await new A2aNodeExecutor(new A2aAgentCards(config, fetchFn as unknown as typeof fetch)).execute(stepInput(CARD_V1));

    expect(fetchFn.mock.calls.length).toBeGreaterThan(1);
    for (const [, init] of fetchFn.mock.calls) expect(init?.redirect).toBe("error");
  });
});
