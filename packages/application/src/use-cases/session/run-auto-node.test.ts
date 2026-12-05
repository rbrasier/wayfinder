import { describe, expect, it, vi } from "vitest";
import { ok, err, domainError } from "@wayfinder/domain";
import type {
  Flow,
  FlowNode,
  ILanguageModel,
  INodeExecutor,
  ISessionRepository,
  ISessionStepOutputRepository,
  NodeExecutionInput,
  Session,
  SessionMessage,
  SessionStepOutput,
} from "@wayfinder/domain";
import { RunAutoNode } from "./run-auto-node";

const usage = {
  promptTokens: 1,
  completionTokens: 1,
  systemTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

const makeSession = (overrides: Partial<Session> = {}): Session => ({
  id: "sess-1",
  flowId: "flow-1",
  userId: "user-1",
  status: "active",
  title: "Buy laptops",
  currentNodeId: "node-1",
  graphCheckpoint: null,
  pendingExecutions: {},
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const makeFlow = (): Flow => ({
  id: "flow-1",
  name: "Procurement Flow",
  description: null,
  icon: null,
  expertRole: null,
  ownerUserId: "user-1",
  status: "published",
  visibility: { kind: "private" },
  permissions: [],
  contextDocs: [],
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const makeNode = (config: Record<string, unknown>): FlowNode => ({
  id: "node-1",
  flowId: "flow-1",
  type: "auto",
  name: "Vendor lookup",
  colour: null,
  positionX: 0,
  positionY: 0,
  config,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const makeMessages = (): SessionMessage[] => [
  { id: "m1", sessionId: "sess-1", role: "user", content: "I need laptops", confidence: null, stepNodeId: "node-1", document: null, createdAt: new Date() },
];

const makeSessions = (session: Session): ISessionRepository =>
  ({
    create: vi.fn(),
    findById: vi.fn().mockResolvedValue(ok(session)),
    listByUser: vi.fn(),
    listAll: vi.fn(),
    update: vi.fn().mockImplementation(async (_id, patch) => ok({ ...session, ...patch })),
  }) as unknown as ISessionRepository;

// Reads see earlier writes, as the database does, and `between` lets a test add
// what a concurrent writer records while the dispatch is out.
const makeStatefulSessions = (session: Session) => {
  const state = { stored: session };
  const repo = {
    ...makeSessions(session),
    findById: vi.fn(async () => ok(state.stored)),
    update: vi.fn(async (_id: string, patch: Partial<Session>) => {
      state.stored = { ...state.stored, ...patch };
      return ok(state.stored);
    }),
  } as unknown as ISessionRepository;
  return { repo, state };
};

const concurrentEntry = { nodeId: "node-7", status: "pending" as const, sentAt: "2026-05-30T10:00:01.000Z" };

const makeLanguageModel = (): ILanguageModel => ({
  provider: "anthropic",
  generateObject: vi.fn().mockResolvedValue(ok({ object: { category: "IT Hardware" }, usage })),
  streamText: vi.fn(),
  streamObject: vi.fn(),
});

const makeStepOutputs = (
  outputs: SessionStepOutput[] = [],
): ISessionStepOutputRepository =>
  ({
    create: vi.fn(),
    listByFlow: vi.fn().mockResolvedValue(ok([])),
    listBySession: vi.fn().mockResolvedValue(ok(outputs)),
  }) as unknown as ISessionStepOutputRepository;

const makeExecutor = (): INodeExecutor & { lastInput: NodeExecutionInput | null } => {
  const ref = { lastInput: null as NodeExecutionInput | null };
  return {
    execute: vi.fn().mockImplementation(async (input: NodeExecutionInput) => {
      ref.lastInput = input;
      return ok({ status: "pending", data: {} });
    }),
    get lastInput() {
      return ref.lastInput;
    },
  } as unknown as INodeExecutor & { lastInput: NodeExecutionInput | null };
};

const baseConfig = {
  instruction: "Look up the preferred vendor.",
  executor: "n8n",
  webhookUrl: "https://n8n.example.com/webhook/abc",
  requestFields: [
    { key: "category", label: "Category", type: "text", optional: false, raw: "Category" },
  ],
  responseFields: [
    { key: "vendor", label: "Vendor", type: "text", optional: false, raw: "Vendor" },
  ],
};

describe("RunAutoNode", () => {
  it("records a pending execution keyed by a generated correlation id and dispatches the executor", async () => {
    const session = makeSession();
    const sessions = makeSessions(session);
    const executor = makeExecutor();

    const useCase = new RunAutoNode(sessions, makeLanguageModel(), { n8n: executor, mock: executor }, makeStepOutputs(), {
      generateCorrelationId: () => "corr-123",
      now: () => new Date("2026-05-30T10:00:00.000Z"),
    });

    const result = await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode(baseConfig),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(result.error).toBeUndefined();
    expect(result.data?.correlationId).toBe("corr-123");
    expect(result.data?.status).toBe("pending");

    expect(sessions.update).toHaveBeenCalledWith("sess-1", {
      pendingExecutions: {
        "corr-123": { nodeId: "node-1", status: "pending", sentAt: "2026-05-30T10:00:00.000Z", request: { category: "IT Hardware" } },
      },
    });
  });

  it("gathers request fields and passes them on the executor input alongside instruction and correlation id", async () => {
    const session = makeSession();
    const executor = makeExecutor();

    const useCase = new RunAutoNode(makeSessions(session), makeLanguageModel(), { n8n: executor, mock: executor }, makeStepOutputs(), {
      generateCorrelationId: () => "corr-123",
      now: () => new Date("2026-05-30T10:00:00.000Z"),
    });

    await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode(baseConfig),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "admin",
    });

    expect(executor.lastInput).toMatchObject({
      nodeId: "node-1",
      sessionId: "sess-1",
      userId: "user-1",
      userRole: "admin",
      flowId: "flow-1",
      sessionTitle: "Buy laptops",
      instruction: "Look up the preferred vendor.",
      correlationId: "corr-123",
      webhookUrl: "https://n8n.example.com/webhook/abc",
      fields: { category: "IT Hardware" },
    });
    expect(executor.lastInput?.flowSlug).toBe("procurement-flow");
  });

  it("preserves existing pending executions when adding a new one", async () => {
    const session = makeSession({
      pendingExecutions: { "old-corr": { nodeId: "node-9", status: "pending", sentAt: "2026-05-01T00:00:00.000Z" } },
    });

    const sessions = makeSessions(session);
    const useCase = new RunAutoNode(sessions, makeLanguageModel(), { n8n: makeExecutor(), mock: makeExecutor() }, makeStepOutputs(), {
      generateCorrelationId: () => "corr-123",
      now: () => new Date("2026-05-30T10:00:00.000Z"),
    });

    await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode(baseConfig),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(sessions.update).toHaveBeenCalledWith("sess-1", {
      pendingExecutions: {
        "old-corr": { nodeId: "node-9", status: "pending", sentAt: "2026-05-01T00:00:00.000Z" },
        "corr-123": { nodeId: "node-1", status: "pending", sentAt: "2026-05-30T10:00:00.000Z", request: { category: "IT Hardware" } },
      },
    });
  });

  it("dispatches with empty fields when the node declares no request fields", async () => {
    const session = makeSession();
    const executor = makeExecutor();
    const languageModel = makeLanguageModel();

    const useCase = new RunAutoNode(makeSessions(session), languageModel, { n8n: executor, mock: executor }, makeStepOutputs(), {
      generateCorrelationId: () => "corr-123",
      now: () => new Date(),
    });

    await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode({ ...baseConfig, requestFields: [] }),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(languageModel.generateObject).not.toHaveBeenCalled();
    expect(executor.lastInput?.fields).toEqual({});
  });

  it("returns a validation error when an n8n node has no webhook URL", async () => {
    const session = makeSession();

    const useCase = new RunAutoNode(makeSessions(session), makeLanguageModel(), { n8n: makeExecutor(), mock: makeExecutor() }, makeStepOutputs(), {
      generateCorrelationId: () => "corr-123",
      now: () => new Date(),
    });

    const result = await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode({ ...baseConfig, webhookUrl: "" }),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(result.error?.code).toBe("VALIDATION_FAILED");
  });

  it("does not record a pending execution when field extraction fails", async () => {
    const session = makeSession();
    const sessions = makeSessions(session);
    const languageModel = makeLanguageModel();
    (languageModel.generateObject as ReturnType<typeof vi.fn>).mockResolvedValue(
      err(domainError("INFRA_FAILURE", "model down")),
    );

    const useCase = new RunAutoNode(sessions, languageModel, { n8n: makeExecutor(), mock: makeExecutor() }, makeStepOutputs(), {
      generateCorrelationId: () => "corr-123",
      now: () => new Date(),
    });

    const result = await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode(baseConfig),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(result.error).toBeDefined();
    expect(sessions.update).not.toHaveBeenCalled();
  });

  it("resolves a request field bound to a prior step output without calling the model", async () => {
    const session = makeSession();
    const executor = makeExecutor();
    const languageModel = makeLanguageModel();
    const priorOutput: SessionStepOutput = {
      id: "out-1",
      sessionId: "sess-1",
      flowId: "flow-1",
      nodeId: "node-0",
      messageId: null,
      fields: [{ key: "vendor", label: "Vendor", type: "text", value: "Acme Corp" }],
      createdAt: new Date("2026-05-01T00:00:00.000Z"),
      updatedAt: new Date("2026-05-01T00:00:00.000Z"),
    };

    const useCase = new RunAutoNode(
      makeSessions(session),
      languageModel,
      { n8n: executor, mock: executor },
      makeStepOutputs([priorOutput]),
      { generateCorrelationId: () => "corr-123", now: () => new Date() },
    );

    await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode({
        ...baseConfig,
        requestFields: [
          { key: "category", label: "Category", type: "text", optional: false, raw: "Category" },
        ],
        requestFieldValues: {
          category: { kind: "step_field", nodeId: "node-0", fieldKey: "vendor" },
        },
      }),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(languageModel.generateObject).not.toHaveBeenCalled();
    expect(executor.lastInput?.fields).toEqual({ category: "Acme Corp" });
  });

  it("routes to the mock executor and returns its synchronous completed data", async () => {
    const session = makeSession();
    const n8nExecutor = makeExecutor();
    const mockExecutor: INodeExecutor = {
      execute: vi
        .fn()
        .mockResolvedValue(ok({ status: "completed", data: { vendor: "Mocked Co" } })),
    };

    const useCase = new RunAutoNode(
      makeSessions(session),
      makeLanguageModel(),
      { n8n: n8nExecutor, mock: mockExecutor },
      makeStepOutputs(),
      { generateCorrelationId: () => "corr-123", now: () => new Date() },
    );

    const result = await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode({ ...baseConfig, executor: "mock", webhookUrl: "" }),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(mockExecutor.execute).toHaveBeenCalled();
    expect(n8nExecutor.execute).not.toHaveBeenCalled();
    expect(result.data?.status).toBe("completed");
    expect(result.data?.data).toEqual({ vendor: "Mocked Co" });
  });

  it("refuses to dispatch when a required input resolves blank, and records nothing", async () => {
    const session = makeSession();
    const sessions = makeSessions(session);
    const executor = makeExecutor();
    const useCase = new RunAutoNode(sessions, makeLanguageModel(), { n8n: executor, mock: executor }, makeStepOutputs());

    const result = await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode({
        ...baseConfig,
        requestFields: [
          ...baseConfig.requestFields,
          { key: "regs", label: "Other registration numbers", type: "text", optional: false, raw: "Other registration numbers" },
          { key: "note", label: "Note", type: "text", optional: true, raw: "Note" },
        ],
        requestFieldValues: { regs: { kind: "step_field", nodeId: "node-0", fieldKey: "regs_found" } },
      }),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(result.error?.code).toBe("VALIDATION_FAILED");
    expect(result.error?.message).toBe("Required inputs are blank: Other registration numbers.");
    expect(executor.execute).not.toHaveBeenCalled();
    expect(sessions.update).not.toHaveBeenCalled();
  });

  it("removes only its own pending entry when the executor refuses, keeping one recorded meanwhile", async () => {
    const session = makeSession({ pendingExecutions: { "corr-old": { nodeId: "node-0", status: "pending", sentAt: "2026-05-30T09:00:00.000Z" } } });
    const { repo: sessions, state } = makeStatefulSessions(session);
    const refusing = {
      execute: vi.fn(async () => {
        state.stored = { ...state.stored, pendingExecutions: { ...state.stored.pendingExecutions, "corr-other": concurrentEntry } };
        return err(domainError("VALIDATION_FAILED", "Workflow refused"));
      }),
    } as unknown as INodeExecutor;
    const useCase = new RunAutoNode(sessions, makeLanguageModel(), { n8n: refusing, mock: refusing }, makeStepOutputs(), {
      generateCorrelationId: () => "corr-new",
      now: () => new Date("2026-05-30T10:00:00.000Z"),
    });

    const result = await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode(baseConfig),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(result.error?.message).toBe("Workflow refused");
    expect(state.stored.pendingExecutions).toEqual({ "corr-old": session.pendingExecutions["corr-old"], "corr-other": concurrentEntry });
  });

  it("writes the pending entry against the session version it read, retrying once on a lost race", async () => {
    const session = makeSession({ version: 4 } as Partial<Session>);
    const sessions = makeSessions(session);
    vi.mocked(sessions.update)
      .mockResolvedValueOnce(err(domainError("CONFLICT", "Session was modified concurrently.")))
      .mockImplementation(async (_id, patch) => ok({ ...session, ...patch }));
    const useCase = new RunAutoNode(sessions, makeLanguageModel(), { n8n: makeExecutor(), mock: makeExecutor() }, makeStepOutputs(), {
      generateCorrelationId: () => "corr-123",
      now: () => new Date("2026-05-30T10:00:00.000Z"),
    });

    const result = await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode(baseConfig),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(result.error).toBeUndefined();
    expect(sessions.update).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sessions.update).mock.calls[0]![1]).toMatchObject({ expectedVersion: 4 });
  });

  const AGENT_CARD = "https://agents.example.com/stock-check/.well-known/agent-card.json";

  it("routes an agent step to the A2A executor and keeps the task it was given", async () => {
    const session = makeSession();
    const { repo: sessions, state } = makeStatefulSessions(session);
    const n8nExecutor = makeExecutor();
    const agentExecutor = makeExecutor();
    const a2aTask = {
      endpoint: "https://agents.example.com/stock-check/a2a",
      protocolVersion: "1.0",
      taskId: "task-9",
      deadlineAt: "2026-01-01T00:10:00.000Z",
    };
    vi.mocked(agentExecutor.execute).mockImplementation(async () => {
      state.stored = { ...state.stored, pendingExecutions: { ...state.stored.pendingExecutions, "corr-other": concurrentEntry } };
      return ok({ status: "pending", data: {}, a2aTask });
    });
    const useCase = new RunAutoNode(
      sessions,
      makeLanguageModel(),
      { n8n: n8nExecutor, mock: n8nExecutor, a2a: agentExecutor },
      makeStepOutputs(),
      { generateCorrelationId: () => "corr-agent", now: () => new Date() },
    );

    const result = await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode({ ...baseConfig, executor: "a2a", webhookUrl: "", agentId: AGENT_CARD, deadlineSeconds: 600 }),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(result.data?.status).toBe("pending");
    expect(n8nExecutor.execute).not.toHaveBeenCalled();
    const sent = vi.mocked(agentExecutor.execute).mock.calls[0]![0];
    expect(sent.agentId).toBe(AGENT_CARD);
    expect(sent.deadlineSeconds).toBe(600);
    expect(sent.correlationId).toBe("corr-agent");
    expect(state.stored.pendingExecutions["corr-agent"]).toMatchObject({ nodeId: "node-1", status: "pending", a2aTask });
    expect(state.stored.pendingExecutions["corr-other"]).toEqual(concurrentEntry);
  });

  it("drops the pending entry and reports the failure when the agent's task cannot be stored", async () => {
    const session = makeSession();
    const { repo: sessions, state } = makeStatefulSessions(session);
    const agentExecutor = makeExecutor();
    vi.mocked(agentExecutor.execute).mockImplementation(async () => {
      vi.mocked(sessions.update).mockResolvedValueOnce(err(domainError("INFRA_FAILURE", "db down")));
      return ok({
        status: "pending",
        data: {},
        a2aTask: { endpoint: "https://agents.example.com/a2a", protocolVersion: "1.0", taskId: "task-9", deadlineAt: "2026-01-01T00:10:00.000Z" },
      });
    });
    const useCase = new RunAutoNode(sessions, makeLanguageModel(), { n8n: makeExecutor(), mock: makeExecutor(), a2a: agentExecutor }, makeStepOutputs(), {
      generateCorrelationId: () => "corr-agent",
      now: () => new Date(),
    });

    const result = await useCase.execute({
      session,
      flow: makeFlow(),
      node: makeNode({ ...baseConfig, executor: "a2a", webhookUrl: "", agentId: AGENT_CARD }),
      messages: makeMessages(),
      userId: "user-1",
      userRole: "user",
    });

    expect(result.error?.message).toBe("db down");
    expect(state.stored.pendingExecutions["corr-agent"]).toBeUndefined();
  });

  it("refuses an agent step with no agent, or on an install without A2A agents", async () => {
    const session = makeSession();
    const executor = makeExecutor();
    const withAgents = new RunAutoNode(makeSessions(session), makeLanguageModel(), { n8n: executor, mock: executor, a2a: executor }, makeStepOutputs());
    const withoutAgents = new RunAutoNode(makeSessions(session), makeLanguageModel(), { n8n: executor, mock: executor }, makeStepOutputs());
    const run = (useCase: RunAutoNode, agentId: string | null) =>
      useCase.execute({
        session,
        flow: makeFlow(),
        node: makeNode({ ...baseConfig, executor: "a2a", webhookUrl: "", agentId }),
        messages: makeMessages(),
        userId: "user-1",
        userRole: "user",
      });

    expect((await run(withAgents, null)).error?.code).toBe("VALIDATION_FAILED");
    expect((await run(withoutAgents, AGENT_CARD)).error?.code).toBe("VALIDATION_FAILED");
    expect(executor.execute).not.toHaveBeenCalled();
  });
});
