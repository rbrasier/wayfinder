import { beforeEach, describe, expect, it, vi } from "vitest";

const { kickUnattendedRun, prepareConversationalStep } = vi.hoisted(() => ({
  kickUnattendedRun: vi.fn(),
  prepareConversationalStep: vi.fn(),
}));
vi.mock("./unattended-runs", () => ({ kickUnattendedRun, prepareConversationalStep }));

import { applyAgentStepResult } from "./agent-step-result";

const agentNode = {
  id: "node-agent",
  name: "Stock check",
  type: "auto",
  config: {
    executor: "a2a",
    responseFields: [
      { key: "in_stock", label: "Item is in stock", type: "yesno", optional: false, raw: "" },
      { key: "ref", label: "Reference", type: "text", optional: true, raw: "" },
    ],
  },
};
const evaluateNode = { id: "node-evaluate", name: "Evaluate", type: "conversational", config: {} };

const makeContainer = (nextNode: { id: string; type: string }, applied = { applied: true, advanced: true }) => {
  const nodes: Record<string, unknown> = { [agentNode.id]: agentNode, [evaluateNode.id]: evaluateNode, [nextNode.id]: nextNode };
  return {
    repos: {
      flowNodes: { findById: vi.fn(async (id: string) => ({ data: nodes[id] ?? null })) },
      sessions: { findById: vi.fn(async () => ({ data: { id: "sess-1", origin: "manual", currentNodeId: nextNode.id } })) },
    },
    useCases: { applyAutoNodeResult: { execute: vi.fn(async () => ({ data: applied })) } },
  };
};

type TestContainer = ReturnType<typeof makeContainer>;
const run = (container: TestContainer, status: "completed" | "failed", data: Record<string, unknown> = {}, message?: string) =>
  applyAgentStepResult(container as never, { sessionId: "sess-1", correlationId: "corr-1", nodeId: agentNode.id, status, data, message });

describe("applyAgentStepResult", () => {
  beforeEach(() => {
    kickUnattendedRun.mockReset();
    prepareConversationalStep.mockReset();
  });

  it("applies the result through the shared use case, which records it in the chat", async () => {
    const container = makeContainer(evaluateNode);

    await run(container, "completed", { in_stock: "No" }, "Two left.");

    expect(container.useCases.applyAutoNodeResult.execute).toHaveBeenCalledWith({
      sessionId: "sess-1",
      correlationId: "corr-1",
      nodeId: agentNode.id,
      status: "completed",
      data: { in_stock: "No" },
      message: "Two left.",
    });
  });

  it("opens a conversational next step and hands a step the driver runs to the driver", async () => {
    await run(makeContainer(evaluateNode), "completed", { in_stock: "Yes" });
    expect(prepareConversationalStep).toHaveBeenCalledTimes(1);
    expect(kickUnattendedRun).not.toHaveBeenCalled();

    await run(makeContainer({ id: "node-task", type: "ai_task" }), "completed", { in_stock: "Yes" });
    expect(kickUnattendedRun).toHaveBeenCalledWith(expect.anything(), { sessionId: "sess-1" });
  });

  it("does not move on after a failure", async () => {
    await run(makeContainer(evaluateNode, { applied: true, advanced: false }), "failed", {}, "timeout");

    expect(prepareConversationalStep).not.toHaveBeenCalled();
    expect(kickUnattendedRun).not.toHaveBeenCalled();
  });

  it("does nothing more for a stale or repeated result", async () => {
    const container = makeContainer(evaluateNode, { applied: false, advanced: false });

    expect(await run(container, "completed", { in_stock: "Yes" })).toEqual({ applied: false, advanced: false });
    expect(container.repos.sessions.findById).not.toHaveBeenCalled();
  });
});
