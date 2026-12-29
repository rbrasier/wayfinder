import { describe, expect, it } from "vitest";
import { ok } from "@wayfinder/domain";
import { answering, buildAgentTaskHarness, reporting } from "./__fixtures__/agent-task-harness";

const reviewer = "reviewer-1";
const failedTask = async () => {
  const harness = buildAgentTaskHarness();
  const task = await harness.reach(ok(reporting("failed", "Not our customer.")));
  return { harness, task };
};

describe("who may act on an agent's task", () => {
  it("refuses everyone but the person it waits for, the run owner included", async () => {
    const { harness, task } = await failedTask();
    const input = { taskId: task.id, userId: "owner-1" };

    const refusals = await Promise.all([
      harness.reply.execute({ ...input, text: "x" }),
      harness.draft.execute({ ...input, text: "x" }),
      harness.confirm.execute({ ...input, values: { score: "1" } }),
      harness.retry.execute(input),
      harness.stop.execute(input),
    ]);

    expect(refusals.map((refusal) => refusal.error?.code)).toEqual(Array(5).fill("FORBIDDEN"));
    expect(harness.latest()).toEqual(task);
  });

  it("falls back to the run owner when the named person's account is gone", async () => {
    const { harness, task } = await failedTask();
    harness.agentTasks.add({ ...task, awaitingUserId: null });

    const stopped = await harness.stop.execute({ taskId: task.id, userId: "owner-1" });

    expect(stopped.error).toBeUndefined();
  });

  it("refuses once the run has moved on or someone has acted", async () => {
    const { harness, task } = await failedTask();
    harness.updateSession({ status: "cancelled" });

    const late = await harness.confirm.execute({ taskId: task.id, userId: reviewer, values: { score: "1" } });

    expect(late.error?.code).toBe("CONFLICT");
  });
});

describe("ReplyToAgent", () => {
  it("queues the reply and audits it without its text", async () => {
    const harness = buildAgentTaskHarness({ origin: "webhook" });
    const task = await harness.reach(ok(reporting("needs_reply", "Which country?")));

    await harness.reply.execute({ taskId: task.id, userId: reviewer, text: "GB" });

    expect(harness.latest()).toMatchObject({ state: "queued", awaitingUserId: null, waitingSince: null });
    expect(harness.latest().exchange.at(-1)).toMatchObject({ from: "person", userId: reviewer, text: "GB" });
    expect(harness.auditLogger.entries.at(-1)).toMatchObject({
      action: "agent.task.replied", actorId: reviewer,
      metadata: { agentClassification: expect.stringMatching(/^(internal|external)$/) },
    });
    expect(JSON.stringify(harness.auditLogger.entries)).not.toContain("GB");
  });

  it("refuses a blank reply, and one to a task that is not asking", async () => {
    const { harness, task } = await failedTask();

    expect((await harness.reply.execute({ taskId: task.id, userId: reviewer, text: " " })).error?.code).toBe(
      "VALIDATION_FAILED",
    );
    expect((await harness.reply.execute({ taskId: task.id, userId: reviewer, text: "hi" })).error?.code).toBe("CONFLICT");
  });
});

describe("entering the result by hand", () => {
  it("drafts the fields for the person to check, without storing a result", async () => {
    const { harness, task } = await failedTask();
    Object.assign(harness.modelReply, { score: "", note: "Called them" });

    const drafted = await harness.draft.execute({ taskId: task.id, userId: reviewer, text: "I called them" });

    expect(drafted.data?.values).toEqual({ score: "", note: "Called them" });
    expect(drafted.data?.problems).toHaveLength(1);
    expect(harness.latest().draftResult).toEqual({ score: "", note: "Called them" });
    expect(harness.stepOutputs.rows).toHaveLength(0);
  });

  it("stores what the person confirmed as theirs, not the agent's", async () => {
    const { harness, task } = await failedTask();

    const confirmed = await harness.confirm.execute({
      taskId: task.id,
      userId: reviewer,
      values: { score: "40", note: "", unknown: "ignored" },
    });

    expect(confirmed.error).toBeUndefined();
    expect(harness.latest()).toMatchObject({ state: "succeeded", draftResult: null });
    expect(harness.stepOutputs.rows[0]!.fields).toEqual([
      expect.objectContaining({ key: "score", value: "40", suppliedBy: { kind: "person", userId: reviewer } }),
      expect.objectContaining({ key: "note", value: "" }),
    ]);
    expect(harness.messages.rows[0]!.aiPayload?.contextGathered[0]).toEqual({ key: "Score", value: "40" });
    expect(harness.auditLogger.entries.at(-1)).toMatchObject({
      action: "agent.task.result_entered",
      metadata: expect.objectContaining({ failureReason: "Not our customer." }),
    });
  });

  it("refuses a result with a required field missing", async () => {
    const { harness, task } = await failedTask();

    const confirmed = await harness.confirm.execute({ taskId: task.id, userId: reviewer, values: { note: "x" } });

    expect(confirmed.error?.code).toBe("VALIDATION_FAILED");
    expect(harness.latest().state).toBe("needs_result");
  });
});

describe("RetryAgentTask", () => {
  it("closes the attempt and starts the next with the same request and a fresh time limit", async () => {
    const { harness, task } = await failedTask();
    harness.clock.now = new Date("2026-01-01T12:00:00Z");

    const retried = await harness.retry.execute({ taskId: task.id, userId: reviewer });

    expect(harness.agentTasks.rows.get(task.id)!.state).toBe("retried");
    expect(retried.data).toMatchObject({
      attempt: 2,
      state: "queued",
      request: task.request,
      deadlineAt: new Date("2026-01-01T13:00:00Z"),
    });
    expect(Object.keys(harness.session().pendingExecutions)).toEqual([retried.data!.correlationId]);
    expect(harness.auditLogger.entries.at(-1)).toMatchObject({
      action: "agent.task.retried",
      metadata: { agentClassification: expect.stringMatching(/^(internal|external)$/) },
    });

    harness.replies.push(ok(answering({ score: "9" })));
    await harness.advance.execute();
    expect(harness.sent.at(-1)).toMatchObject({ taskId: null, contextId: null });
    expect(harness.latest().state).toBe("succeeded");
  });

  it("refuses while the agent is disabled, leaving the task as it was", async () => {
    const { harness, task } = await failedTask();
    harness.agent.current = { ...harness.agent.current!, status: "disabled" };

    const retried = await harness.retry.execute({ taskId: task.id, userId: reviewer });

    expect(retried.error?.message).toContain("disabled");
    expect(harness.latest()).toEqual(task);
  });
});

describe("while agents are switched off", () => {
  it("refuses to ask the agent again, but still takes a person's result", async () => {
    const { harness, task } = await failedTask();
    harness.agentUse.enabled = ok(false);

    const retried = await harness.retry.execute({ taskId: task.id, userId: reviewer });
    const confirmed = await harness.confirm.execute({ taskId: task.id, userId: reviewer, values: { score: "1" } });

    expect(retried.error?.message).toContain("switched off");
    expect(confirmed.error).toBeUndefined();
    expect(harness.latest().state).toBe("succeeded");
  });
});

describe("StopAgentTask", () => {
  it("cancels the run; the worker then closes the task and tells the agent", async () => {
    const { harness, task } = await failedTask();

    await harness.stop.execute({ taskId: task.id, userId: reviewer });
    await harness.advance.execute();

    expect(harness.session().status).toBe("cancelled");
    expect(harness.latest().state).toBe("stopped");
    expect(harness.cancelled).toEqual(["remote-1"]);
    expect(harness.auditLogger.entries.at(-1)).toMatchObject({
      action: "agent.task.stopped",
      metadata: { agentClassification: expect.stringMatching(/^(internal|external)$/) },
    });
  });
});
