import { describe, expect, it, vi } from "vitest";
import { domainError, err, ok } from "@wayfinder/domain";
import type {
  FlowEdge,
  FlowNode,
  IFlowEdgeRepository,
  IFlowNodeRepository,
  ISessionEventBus,
  ISessionMessageRepository,
  ISessionRepository,
  ISessionStepOutputRepository,
  PendingExecutions,
  Session,
} from "@wayfinder/domain";
import { ApplyAutoNodeResult } from "./apply-auto-node-result";

const makeSession = (pendingExecutions: PendingExecutions): Session => ({
  id: "sess-1",
  flowId: "flow-1",
  userId: "user-1",
  status: "active",
  title: "Buy laptops",
  currentNodeId: "node-1",
  graphCheckpoint: null,
  pendingExecutions,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const autoNode: FlowNode = {
  id: "node-1",
  flowId: "flow-1",
  type: "auto",
  name: "Vendor lookup",
  colour: null,
  positionX: 0,
  positionY: 0,
  config: {
    instruction: "x",
    executor: "n8n",
    webhookUrl: "https://example.com",
    responseFields: [
      { key: "vendor", label: "Vendor", type: "text", optional: false, raw: "Vendor" },
      { key: "tier", label: "Tier", type: "text", options: ["Gold", "Silver"], optional: false, raw: "Tier" },
    ],
  },
  createdAt: new Date(),
  updatedAt: new Date(),
};

const makeSessions = (session: Session) => {
  const updates: Array<Record<string, unknown>> = [];
  const repo = {
    create: vi.fn(),
    findById: vi.fn().mockResolvedValue(ok(session)),
    listByUser: vi.fn(),
    listAll: vi.fn(),
    update: vi.fn().mockImplementation(async (_id, patch) => {
      updates.push(patch);
      return ok({ ...session, ...patch });
    }),
  } as unknown as ISessionRepository;
  return { repo, updates };
};

const makeNodes = (): IFlowNodeRepository =>
  ({
    create: vi.fn(),
    findById: vi.fn().mockResolvedValue(ok(autoNode)),
    listByFlow: vi.fn(),
    update: vi.fn(),
    updatePosition: vi.fn(),
    delete: vi.fn(),
  }) as unknown as IFlowNodeRepository;

const makeEdges = (edges: FlowEdge[]): IFlowEdgeRepository =>
  ({
    create: vi.fn(),
    listByFlow: vi.fn().mockResolvedValue(ok(edges)),
    delete: vi.fn(),
  }) as unknown as IFlowEdgeRepository;

const makeStepOutputs = () => {
  const repo = {
    create: vi.fn().mockResolvedValue(ok({ id: "out-1" })),
    listByFlow: vi.fn(),
  } as unknown as ISessionStepOutputRepository;
  return repo;
};

const edge = (from: string, to: string): FlowEdge => ({
  id: `${from}-${to}`,
  flowId: "flow-1",
  fromNodeId: from,
  toNodeId: to,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const pending = (): PendingExecutions => ({
  "corr-1": { nodeId: "node-1", status: "pending", sentAt: "2026-05-30T10:00:00.000Z" },
});

describe("ApplyAutoNodeResult", () => {
  it("coerces the response, persists a step output, clears the pending entry and advances", async () => {
    const session = makeSession(pending());
    const { repo: sessions, updates } = makeSessions(session);
    const stepOutputs = makeStepOutputs();

    const useCase = new ApplyAutoNodeResult(sessions, makeNodes(), makeEdges([edge("node-1", "node-2")]), stepOutputs);

    const result = await useCase.execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "Acme", tier: "gold", extra: "ignored" },
    });

    expect(result.error).toBeUndefined();
    expect(result.data?.applied).toBe(true);
    expect(result.data?.advanced).toBe(true);

    expect(stepOutputs.create).toHaveBeenCalledWith({
      sessionId: "sess-1",
      flowId: "flow-1",
      nodeId: "node-1",
      messageId: null,
      fields: [
        { key: "vendor", label: "Vendor", type: "text", options: undefined, value: "Acme" },
        { key: "tier", label: "Tier", type: "text", options: ["Gold", "Silver"], value: "Gold" },
      ],
    });

    const advanceUpdate = updates.find((patch) => "currentNodeId" in patch);
    expect(advanceUpdate?.currentNodeId).toBe("node-2");
    expect((advanceUpdate?.pendingExecutions as PendingExecutions)["corr-1"]).toBeUndefined();
  });

  it("trims a value by default, as the ordinary coercion always has", async () => {
    const session = makeSession(pending());
    const { repo: sessions } = makeSessions(session);
    const stepOutputs = makeStepOutputs();

    await new ApplyAutoNodeResult(
      sessions,
      makeNodes(),
      makeEdges([edge("node-1", "node-2")]),
      stepOutputs,
    ).execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "  Acme \n" },
    });

    const persisted = (stepOutputs.create as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(persisted.fields[0].value).toBe("Acme");
  });

  it("preserves the received bytes when the step ran a verbatim-only connection", async () => {
    const session = makeSession(pending());
    const { repo: sessions } = makeSessions(session);
    const stepOutputs = makeStepOutputs();

    await new ApplyAutoNodeResult(
      sessions,
      makeNodes(),
      makeEdges([edge("node-1", "node-2")]),
      stepOutputs,
    ).execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "  Acme \n" },
      verbatim: true,
    });

    // Trimming is a transformation, and this connection was marked as one
    // Wayfinder does not transform.
    const persisted = (stepOutputs.create as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(persisted.fields[0].value).toBe("  Acme \n");
  });

  it("gives each captured field only the source records its own value draws on", async () => {
    const session = makeSession(pending());
    const { repo: sessions } = makeSessions(session);
    const stepOutputs = makeStepOutputs();
    const source = (locator: string, title: string) => ({
      serverId: "mcp-1",
      serverLabel: "Suppliers",
      toolName: "search_suppliers",
      locator,
      title,
      url: `https://suppliers.example/${locator}`,
      recordedAt: null,
    });
    const acme = source("sup-1", "Acme");
    const globex = source("sup-2", "Globex");

    await new ApplyAutoNodeResult(
      sessions,
      makeNodes(),
      makeEdges([edge("node-1", "node-2")]),
      stepOutputs,
    ).execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "completed",
      // `tier` came back blank, so it has nothing to cite.
      data: { vendor: "Acme" },
      citations: [acme, globex],
    });

    const persisted = (stepOutputs.create as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(persisted.fields[0].citations).toEqual([acme]);
    expect(persisted.fields[1]).not.toHaveProperty("citations");
  });

  it("adds no citations member when the result carried none", async () => {
    const session = makeSession(pending());
    const { repo: sessions } = makeSessions(session);
    const stepOutputs = makeStepOutputs();

    await new ApplyAutoNodeResult(
      sessions,
      makeNodes(),
      makeEdges([edge("node-1", "node-2")]),
      stepOutputs,
    ).execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "Acme" },
      citations: [],
    });

    const persisted = (stepOutputs.create as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(persisted.fields[0]).not.toHaveProperty("citations");
  });

  it("completes the session when the auto node has no outgoing edge", async () => {
    const session = makeSession(pending());
    const { repo: sessions, updates } = makeSessions(session);

    const useCase = new ApplyAutoNodeResult(sessions, makeNodes(), makeEdges([]), makeStepOutputs());

    const result = await useCase.execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "Acme" },
    });

    expect(result.data?.advanced).toBe(true);
    const statusUpdate = updates.find((patch) => patch.status === "complete");
    expect(statusUpdate).toBeDefined();
  });

  it("invokes the session-complete notifier when the callback completes the session", async () => {
    const session = makeSession(pending());
    const { repo: sessions } = makeSessions(session);
    const notified: Session[] = [];
    const notifier = {
      execute: async (input: { session: Session }) => {
        notified.push(input.session);
        return ok(null);
      },
    };

    const useCase = new ApplyAutoNodeResult(
      sessions,
      makeNodes(),
      makeEdges([]),
      makeStepOutputs(),
      notifier,
    );

    await useCase.execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "Acme" },
    });

    expect(notified).toHaveLength(1);
    expect(notified[0]?.status).toBe("complete");
  });

  it("does not invoke the notifier when the callback advances to a next node", async () => {
    const session = makeSession(pending());
    const { repo: sessions } = makeSessions(session);
    const notified: Session[] = [];
    const notifier = {
      execute: async (input: { session: Session }) => {
        notified.push(input.session);
        return ok(null);
      },
    };

    const useCase = new ApplyAutoNodeResult(
      sessions,
      makeNodes(),
      makeEdges([edge("node-1", "node-2")]),
      makeStepOutputs(),
      notifier,
    );

    await useCase.execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "Acme" },
    });

    expect(notified).toHaveLength(0);
  });

  it("ignores a callback whose correlation id is not pending (duplicate/stale)", async () => {
    const session = makeSession(pending());
    const { repo: sessions } = makeSessions(session);
    const stepOutputs = makeStepOutputs();

    const useCase = new ApplyAutoNodeResult(sessions, makeNodes(), makeEdges([edge("node-1", "node-2")]), stepOutputs);

    const result = await useCase.execute({
      sessionId: "sess-1",
      correlationId: "unknown-corr",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "Acme" },
    });

    expect(result.error).toBeUndefined();
    expect(result.data?.applied).toBe(false);
    expect(stepOutputs.create).not.toHaveBeenCalled();
    expect(sessions.update).not.toHaveBeenCalled();
  });

  it("ignores a callback whose nodeId does not match the pending entry (session moved on)", async () => {
    const session = makeSession(pending());
    const { repo: sessions } = makeSessions(session);
    const stepOutputs = makeStepOutputs();

    const useCase = new ApplyAutoNodeResult(sessions, makeNodes(), makeEdges([]), stepOutputs);

    const result = await useCase.execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-999",
      status: "completed",
      data: {},
    });

    expect(result.data?.applied).toBe(false);
    expect(stepOutputs.create).not.toHaveBeenCalled();
  });

  it("clears the pending entry without advancing on a failed status", async () => {
    const session = makeSession(pending());
    const { repo: sessions, updates } = makeSessions(session);
    const stepOutputs = makeStepOutputs();

    const useCase = new ApplyAutoNodeResult(sessions, makeNodes(), makeEdges([edge("node-1", "node-2")]), stepOutputs);

    const result = await useCase.execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "failed",
      data: {},
      message: "vendor service unavailable",
    });

    expect(result.data?.applied).toBe(true);
    expect(result.data?.advanced).toBe(false);
    expect(stepOutputs.create).not.toHaveBeenCalled();
    const advanceUpdate = updates.find((patch) => "currentNodeId" in patch);
    expect(advanceUpdate).toBeUndefined();
    const clearUpdate = updates.find((patch) => "pendingExecutions" in patch);
    expect((clearUpdate?.pendingExecutions as PendingExecutions)["corr-1"]).toBeUndefined();
  });

  it("reloads and retries once when a concurrent writer wins the version race", async () => {
    const session = { ...makeSession(pending()), version: 3 };
    const updates: Array<Record<string, unknown>> = [];
    let updateCalls = 0;
    const sessions = {
      create: vi.fn(),
      // Fresh read each attempt returns the (still-pending) session; the second
      // read carries the bumped version the retry writes against.
      findById: vi.fn().mockResolvedValue(ok(session)),
      listByUser: vi.fn(),
      listAll: vi.fn(),
      update: vi.fn().mockImplementation(async (_id, patch) => {
        updates.push(patch);
        updateCalls += 1;
        // First write loses the optimistic-version race, second wins.
        if (updateCalls === 1) return err(domainError("CONFLICT", "modified concurrently"));
        return ok({ ...session, ...patch });
      }),
    } as unknown as ISessionRepository;

    const useCase = new ApplyAutoNodeResult(
      sessions,
      makeNodes(),
      makeEdges([edge("node-1", "node-2")]),
      makeStepOutputs(),
    );

    const result = await useCase.execute({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "Acme" },
    });

    expect(result.error).toBeUndefined();
    expect(result.data?.advanced).toBe(true);
    expect(updateCalls).toBe(2);
    // Both attempts thread the expected version so the guard can fire.
    expect(updates.every((patch) => "expectedVersion" in patch)).toBe(true);
  });

  it("matches by nodeId when the callback omits a correlation id", async () => {
    const session = makeSession(pending());
    const { repo: sessions } = makeSessions(session);
    const stepOutputs = makeStepOutputs();

    const useCase = new ApplyAutoNodeResult(sessions, makeNodes(), makeEdges([edge("node-1", "node-2")]), stepOutputs);

    const result = await useCase.execute({
      sessionId: "sess-1",
      nodeId: "node-1",
      status: "completed",
      data: { vendor: "Acme" },
    });

    expect(result.data?.applied).toBe(true);
    expect(stepOutputs.create).toHaveBeenCalled();
  });
});

describe("ApplyAutoNodeResult outcome message", () => {
  const withRequest = (): PendingExecutions => ({
    "corr-1": { ...pending()["corr-1"]!, request: { category: "IT Hardware" } },
  });

  const makeOutcomeMessages = () => {
    const create = vi.fn().mockResolvedValue(ok({ id: "msg-9", seq: 9 }));
    const publish = vi.fn().mockResolvedValue(ok(undefined));
    return {
      deps: { sessionMessages: { create } as unknown as ISessionMessageRepository, sessionEvents: { publish } as unknown as ISessionEventBus },
      create,
      publish,
    };
  };

  const nodesReturning = (node: FlowNode): IFlowNodeRepository =>
    ({ findById: vi.fn().mockResolvedValue(ok(node)) }) as unknown as IFlowNodeRepository;

  const apply = (
    outcome: ReturnType<typeof makeOutcomeMessages>,
    input: { status: "completed" | "failed"; data?: Record<string, unknown>; message?: string; correlationId?: string },
    nodes: IFlowNodeRepository = makeNodes(),
  ) =>
    new ApplyAutoNodeResult(
      makeSessions(makeSession(withRequest())).repo,
      nodes,
      makeEdges([edge("node-1", "node-2")]),
      makeStepOutputs(),
      undefined,
      undefined,
      outcome.deps,
    ).execute({ sessionId: "sess-1", correlationId: input.correlationId ?? "corr-1", nodeId: "node-1", status: input.status, data: input.data ?? {}, message: input.message });

  it("records a completed result in the chat with what was sent, what came back and its outcome", async () => {
    const outcome = makeOutcomeMessages();

    await apply(outcome, { status: "completed", data: { vendor: "Acme", tier: "Gold" } });

    expect(outcome.create).toHaveBeenCalledWith({
      sessionId: "sess-1",
      role: "system",
      content: "Completed automated step: Vendor lookup.",
      stepNodeId: "node-1",
      aiPayload: {
        response: "",
        rationale: "",
        stepCompleteConfidence: 0,
        contextGathered: [
          { key: "Vendor lookup: Vendor", value: "Acme" },
          { key: "Vendor lookup: Tier", value: "Gold" },
        ],
        stepRequest: { category: "IT Hardware" },
        stepOutcome: "completed",
      },
    });
    expect(outcome.publish).toHaveBeenCalledWith("sess-1", { type: "message.created", seq: 9 });
    expect(outcome.publish).toHaveBeenCalledWith("sess-1", { type: "session.updated" });
  });

  it("records a failed result with the reason and no gathered context", async () => {
    const outcome = makeOutcomeMessages();

    await apply(outcome, { status: "failed", message: "the workflow timed out" });

    expect(outcome.create).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "This automated step (Vendor lookup) could not finish: the workflow timed out.",
        aiPayload: expect.objectContaining({ contextGathered: [], stepRequest: { category: "IT Hardware" }, stepOutcome: "failed" }),
      }),
    );
  });

  it("records nothing for a stale or repeated result", async () => {
    const outcome = makeOutcomeMessages();

    await apply(outcome, { status: "completed", correlationId: "corr-gone" });

    expect(outcome.create).not.toHaveBeenCalled();
  });

  it("leaves an MCP step's message to the MCP worker", async () => {
    const outcome = makeOutcomeMessages();

    await apply(outcome, { status: "completed", data: { output: "x" } }, nodesReturning({ ...autoNode, type: "mcp" }));

    expect(outcome.create).not.toHaveBeenCalled();
  });
});
