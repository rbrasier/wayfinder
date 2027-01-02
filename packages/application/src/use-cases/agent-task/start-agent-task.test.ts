import { ok } from "@wayfinder/domain";
import { describe, expect, it } from "vitest";
import { buildAgentTaskHarness } from "./__fixtures__/agent-task-harness";

describe("StartAgentTask", () => {
  it("stores the request and its pending entry together, and sends nothing", async () => {
    const harness = buildAgentTaskHarness();

    const started = await harness.startStep();

    const task = harness.latest();
    expect(started.data).toEqual({ outcome: "waiting_on_agent", agentTaskId: task.id });
    expect(task).toMatchObject({
      state: "queued",
      attempt: 1,
      agentName: "Fraud check",
      agentClassification: "internal",
      actorId: "owner-1",
      deadlineAt: new Date("2026-01-01T11:00:00Z"),
    });
    expect(harness.session().pendingExecutions[task.correlationId]).toMatchObject({ nodeId: "node-ai" });
    expect(harness.unitOfWork.transactionCount).toBe(1);
    expect(harness.sent).toHaveLength(0);
  });

  it("requests only the instruction, the picked inputs and the expected fields", async () => {
    const harness = buildAgentTaskHarness();

    await harness.startStep();

    expect(harness.latest().request).toEqual({
      instruction: "Score the fraud risk.",
      inputs: [
        { key: "customer", label: "Customer", value: "Acme" },
        { key: "amount", label: "Amount", value: "5000" },
      ],
      outputFields: [expect.objectContaining({ key: "score" }), expect.objectContaining({ key: "note" })],
    });
  });

  it("leaves an attempt under way alone", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();

    const again = await harness.startStep();

    expect(again.data?.outcome).toBe("waiting_on_agent");
    expect(harness.agentTasks.rows.size).toBe(1);
  });

  it("reports a finished attempt until the run has moved past it, then starts a new one", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();
    harness.agentTasks.add({ ...harness.latest(), state: "succeeded" });

    expect((await harness.startStep()).data?.outcome).toBe("agent_finished");

    harness.agentTasks.add({ ...harness.latest(), consumedAt: new Date() });
    expect((await harness.startStep()).data?.outcome).toBe("waiting_on_agent");
    expect(harness.latest().attempt).toBe(2);
  });

  it("starts afresh when an open attempt belongs to an earlier visit to the step", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();
    harness.updateSession({ pendingExecutions: {} });

    await harness.startStep();

    expect(harness.latest().attempt).toBe(2);
  });

  // The worker then sends the step to its reviewer, so the run waits rather than fails.
  it.each([
    ["disabled", { id: "agent-1", label: "Fraud check", status: "disabled", classification: "internal" }, {
      agentId: "agent-1", agentName: "Fraud check", agentClassification: "internal",
    }],
    ["gone", null, { agentId: null, agentName: "Unregistered agent", agentClassification: "external" }],
  ])("still stores the task when its agent is %s, and sends nothing", async (_name, agent, expected) => {
    const harness = buildAgentTaskHarness();
    harness.agent.current = agent as never;

    const started = await harness.startStep();
    await harness.advance.execute();

    expect(started.data?.outcome).toBe("waiting_on_agent");
    expect(harness.latest()).toMatchObject({ ...expected, state: "needs_result", awaitingUserId: "reviewer-1" });
    expect(harness.sent).toHaveLength(0);
  });

  it("sends the step to its reviewer while agents are switched off, naming the agent", async () => {
    const harness = buildAgentTaskHarness();
    harness.agentUse.enabled = ok(false);

    await harness.startStep();
    await harness.advance.execute();

    expect(harness.latest()).toMatchObject({
      agentId: "agent-1",
      agentName: "Fraud check",
      state: "needs_result",
      failureReason: expect.stringContaining("switched off"),
    });
    expect(harness.sent).toHaveLength(0);
  });

  it("still reports a finished attempt while agents are switched off", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();
    harness.agentTasks.add({ ...harness.latest(), state: "succeeded" });
    harness.agentUse.enabled = ok(false);

    expect((await harness.startStep()).data?.outcome).toBe("agent_finished");
  });
});
