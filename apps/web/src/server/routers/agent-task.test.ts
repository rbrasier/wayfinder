import { beforeEach, describe, expect, it, vi } from "vitest";
import { domainError, err, ok, type AgentTask } from "@wayfinder/domain";
import type { Container } from "@/lib/container";
import { createCallerFactory, router, type TrpcContext } from "../trpc";
import { agentRouter } from "./agent";
import { agentTaskRouter } from "./agent-task";

const { kickAgentTask } = vi.hoisted(() => ({ kickAgentTask: vi.fn() }));
vi.mock("@/lib/automation/agent-tasks", () => ({ kickAgentTask }));

const createCaller = createCallerFactory(router({ agent: agentRouter, agentTask: agentTaskRouter }));

const SESSION = "11111111-1111-4111-8111-111111111111";
const TASK = "22222222-2222-4222-8222-222222222222";

const task = (overrides: Partial<AgentTask> = {}): AgentTask =>
  ({
    id: TASK,
    sessionId: SESSION,
    nodeId: "node-1",
    agentName: "Fraud check",
    agentClassification: "external",
    state: "needs_result",
    request: { instruction: "Score it.", inputs: [], outputFields: [{ key: "score", label: "Score", type: "text", optional: false }] },
    exchange: [
      { at: "t1", from: "wayfinder", userId: null, text: "Score it." },
      { at: "t2", from: "agent", userId: null, text: "Which year?" },
    ],
    draftResult: { score: "12" },
    failureReason: "The agent refused.",
    awaitingUserId: "reviewer",
    ...overrides,
  }) as AgentTask;

interface SetUpOptions {
  canRead?: boolean;
  agentsSwitchedOn?: boolean;
  isAdmin?: boolean;
}

const setUp = (
  userId: string,
  current: AgentTask | null,
  { canRead = true, agentsSwitchedOn = true, isAdmin = false }: SetUpOptions = {},
) => {
  const publish = vi.fn(async () => undefined);
  const testRemoteAgent = { execute: vi.fn(async () => ok({ name: "", description: "", skills: [] })) };
  const replyToAgent = { execute: vi.fn(async () => ok(task({ state: "queued" }))) };
  const retryAgentTask = { execute: vi.fn(async () => ok(task({ id: "new-attempt", state: "queued" }))) };
  const confirmAgentResult = { execute: vi.fn(async () => err(domainError("FORBIDDEN", "This task is waiting for someone else."))) };
  const session = { id: SESSION, userId: "owner", status: "active", currentNodeId: "node-1" };
  const container = {
    services: { errorLogger: { log: async () => undefined }, sessionEvents: { publish } },
    repos: {
      approvals: { listBySession: async () => ok([]) },
      agentTasks: { listBySession: async () => ok(current ? [current] : []), findLatest: async () => ok(current) },
      sessions: { findById: async () => ok(session) },
      users: { findById: async (id: string) => ok({ id, name: `Name of ${id}`, email: `${id}@agency.test` }) },
    },
    useCases: {
      getSession: { execute: async () => ok({ session, flow: {} }) },
      resolveSessionAccess: {
        execute: async () => (canRead ? ok({ canSend: false, readOnly: true }) : err(domainError("FORBIDDEN", "no"))),
      },
      isFeatureEnabled: { execute: async (key: string) => ok(key === "a2a_agents" && agentsSwitchedOn) },
      isFeatureEnabledForUser: {
        execute: async (_userId: string, key: string) => ok(key === "a2a_agents" && agentsSwitchedOn),
      },
      testRemoteAgent,
      listRemoteAgents: {
        execute: async () =>
          ok([{ id: "agent-1", label: "Fraud check", description: null, classification: "external", cardUrl: "https://agent.test", oauth: { clientId: "secret-ish" } }]),
      },
      replyToAgent,
      retryAgentTask,
      confirmAgentResult,
    },
  } as unknown as Container;
  const caller = createCaller({
    container,
    userId,
    authSessionId: null,
    impersonatorId: null,
    impersonationCookie: null,
    isAdmin,
    permissions: new Set(),
    headers: new Headers(),
  } satisfies TrpcContext);
  return { caller, publish, replyToAgent, retryAgentTask, testRemoteAgent };
};

describe("agentTask.current", () => {
  it("gives the person needed what they have to fill in", async () => {
    const result = await setUp("reviewer", task()).caller.agentTask.current({ sessionId: SESSION });

    expect(result).toMatchObject({ isViewer: true, neededName: "Name of reviewer", draftResult: { score: "12" } });
    expect(result?.fields.map((field) => field.key)).toEqual(["score"]);
    expect(result?.exchange).toEqual([{ at: "t2", from: "agent", text: "Which year?" }]);
  });

  it("tells anyone else who may read the chat who it waits for, without the draft", async () => {
    const result = await setUp("owner", task()).caller.agentTask.current({ sessionId: SESSION });

    expect(result).toMatchObject({ isViewer: false, neededName: "Name of reviewer", draftResult: null, fields: [] });
  });

  it("falls to the run owner when the person needed has gone", async () => {
    const result = await setUp("owner", task({ awaitingUserId: null })).caller.agentTask.current({ sessionId: SESSION });

    expect(result?.isViewer).toBe(true);
  });

  it("is nothing once the task has finished", async () => {
    expect(await setUp("owner", task({ state: "succeeded" })).caller.agentTask.current({ sessionId: SESSION })).toBeNull();
  });

  it("refuses someone who may not read the chat", async () => {
    await expect(setUp("stranger", task(), { canRead: false }).caller.agentTask.current({ sessionId: SESSION })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("agentTask actions", () => {
  beforeEach(() => kickAgentTask.mockClear());

  it("acts as the signed-in user, tells the open chats and works the task at once", async () => {
    const { caller, publish, replyToAgent } = setUp("reviewer", task({ state: "needs_reply" }));

    await caller.agentTask.reply({ taskId: TASK, text: "2026" });

    expect(replyToAgent.execute).toHaveBeenCalledWith({ taskId: TASK, text: "2026", userId: "reviewer" });
    expect(publish).toHaveBeenCalledWith(SESSION, { type: "session.updated" });
    expect(kickAgentTask).toHaveBeenCalledWith(expect.anything(), TASK);
  });

  it("works the new attempt after a retry", async () => {
    await setUp("reviewer", task()).caller.agentTask.retry({ taskId: TASK });

    expect(kickAgentTask).toHaveBeenCalledWith(expect.anything(), "new-attempt");
  });

  it("passes on a refusal and leaves the task alone", async () => {
    await expect(
      setUp("stranger", task()).caller.agentTask.confirmResult({ taskId: TASK, values: { score: "1" } }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(kickAgentTask).not.toHaveBeenCalled();
  });
});

describe("agent.listForAuthors", () => {
  it("shows an author the agent and its marker, not its address or sign-in", async () => {
    const agents = await setUp("author", null).caller.agent.listForAuthors();

    expect(agents).toEqual([{ id: "agent-1", label: "Fraud check", description: null, classification: "external" }]);
  });
});

describe("while a2a_agents is switched off", () => {
  it("closes the register to admins and never contacts an agent", async () => {
    const { caller, testRemoteAgent } = setUp("admin", null, { isAdmin: true, agentsSwitchedOn: false });

    await expect(caller.agent.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.agent.test({ id: TASK })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(testRemoteAgent.execute).not.toHaveBeenCalled();
  });

  it("opens the register to admins once switched on", async () => {
    await expect(setUp("admin", null, { isAdmin: true }).caller.agent.list()).resolves.toHaveLength(1);
  });

  it("offers authors no agents", async () => {
    expect(await setUp("author", null, { agentsSwitchedOn: false }).caller.agent.listForAuthors()).toEqual([]);
  });

  it("still lets the person needed deal with a task already open", async () => {
    const { caller, retryAgentTask } = setUp("reviewer", task(), { agentsSwitchedOn: false });

    expect(await caller.agentTask.current({ sessionId: SESSION })).toMatchObject({ isViewer: true });
    await caller.agentTask.retry({ taskId: TASK });
    expect(retryAgentTask.execute).toHaveBeenCalled();
  });
});
