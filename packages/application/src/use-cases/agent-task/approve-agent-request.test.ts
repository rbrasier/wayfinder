import { describe, expect, it } from "vitest";
import { ok } from "@wayfinder/domain";
import { agentTaskConfig, answering, buildAgentTaskHarness, reporting } from "./__fixtures__/agent-task-harness";

const reachApproval = async (origin: "manual" | "webhook" = "manual") => {
  const harness = buildAgentTaskHarness({ origin });
  harness.markExternal();
  await harness.startStep();
  await harness.advance.execute();
  return { harness, task: harness.latest() };
};

describe("before anything goes to an external agent", () => {
  it("waits for the person in the chat, who needs no email about it", async () => {
    const { harness, task } = await reachApproval("manual");

    expect(task).toMatchObject({ state: "needs_approval", awaitingUserId: "owner-1", outboundMessageId: null });
    expect(harness.sent).toHaveLength(0);
    expect(harness.incidents).toHaveLength(0);
  });

  it("asks the reviewer, by email, when nobody is in the chat", async () => {
    const { harness, task } = await reachApproval("webhook");

    expect(task).toMatchObject({ state: "needs_approval", awaitingUserId: "reviewer-1" });
    expect(harness.incidents[0]).toMatchObject({ need: "approval", recipientUserId: "reviewer-1" });
    expect(harness.sent).toHaveLength(0);
  });

  it("does not ask for an internal agent", async () => {
    const harness = buildAgentTaskHarness();

    await harness.reach(ok(reporting("working")));

    expect(harness.sent).toHaveLength(1);
  });

  it("does not ask when the step's author switched approval off", async () => {
    const config = agentTaskConfig({
      performer: { kind: "agent", agentId: "agent-1", timeLimitMinutes: 60, sendsWithoutApproval: true },
    });
    const harness = buildAgentTaskHarness({}, config);
    harness.markExternal();

    await harness.reach(ok(reporting("working")));

    expect(harness.sent).toHaveLength(1);
    expect(harness.latest()).toMatchObject({ state: "working", approvedByUserId: null });
  });

  it("asks when the agent was marked external after the step started", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();
    harness.markExternal();

    await harness.advance.execute();

    expect(harness.latest().state).toBe("needs_approval");
    expect(harness.sent).toHaveLength(0);
  });

  it("closes the request when the run has moved on", async () => {
    const { harness } = await reachApproval();
    harness.updateSession({ status: "cancelled" });

    await harness.advance.execute();

    expect(harness.latest().state).toBe("stopped");
  });
});

describe("ApproveAgentRequest", () => {
  it("records who approved and when, sends once, and does not count the wait against the agent", async () => {
    const { harness, task } = await reachApproval();
    harness.clock.now = new Date("2026-01-01T15:00:00Z");

    await harness.approve.execute({ taskId: task.id, userId: "owner-1" });

    expect(harness.latest()).toMatchObject({
      state: "queued",
      approvedByUserId: "owner-1",
      approvedAt: harness.clock.now,
      awaitingUserId: null,
      deadlineAt: new Date("2026-01-01T16:00:00Z"),
    });
    expect(harness.auditLogger.entries.at(-1)).toMatchObject({
      actorId: "owner-1",
      action: "agent.task.approved",
      metadata: { agentName: "Fraud check", agentClassification: "external" },
    });

    harness.replies.push(ok(answering({ score: "5" })));
    await harness.advance.execute();
    expect(harness.sent).toHaveLength(1);
    expect(harness.latest().state).toBe("succeeded");
  });

  it("refuses anyone else, and a second approval", async () => {
    const { harness, task } = await reachApproval();

    const other = await harness.approve.execute({ taskId: task.id, userId: "reviewer-1" });
    await harness.approve.execute({ taskId: task.id, userId: "owner-1" });
    harness.agentTasks.add({ ...harness.latest(), awaitingUserId: "owner-1" });
    const again = await harness.approve.execute({ taskId: task.id, userId: "owner-1" });

    expect(other.error?.code).toBe("FORBIDDEN");
    expect(again.error?.code).toBe("CONFLICT");
  });

  it("lets the agent's question be answered without a second approval", async () => {
    const { harness, task } = await reachApproval();
    await harness.approve.execute({ taskId: task.id, userId: "owner-1" });
    harness.replies.push(ok(reporting("needs_reply", "Which country?")));
    await harness.advance.execute();

    await harness.reply.execute({ taskId: task.id, userId: "owner-1", text: "GB" });
    await harness.advance.execute();

    expect(harness.sent).toHaveLength(2);
  });

  it("carries over when a person asks the same agent again", async () => {
    const { harness, task } = await reachApproval("webhook");
    await harness.approve.execute({ taskId: task.id, userId: "reviewer-1" });
    harness.replies.push(ok(reporting("failed", "Busy.")));
    await harness.advance.execute();

    await harness.retry.execute({ taskId: task.id, userId: "reviewer-1" });
    await harness.advance.execute();

    expect(harness.sent).toHaveLength(2);
    expect(harness.latest()).toMatchObject({ attempt: 2, approvedByUserId: "reviewer-1" });
  });
});

describe("DeclineAgentRequest", () => {
  it("sends nothing and asks the reviewer for the result", async () => {
    const { harness, task } = await reachApproval();

    await harness.decline.execute({ taskId: task.id, userId: "owner-1" });
    await harness.advance.execute();

    expect(harness.sent).toHaveLength(0);
    expect(harness.latest()).toMatchObject({
      state: "needs_result",
      awaitingUserId: "reviewer-1",
      approvedAt: null,
      failureReason: "Sending this to Fraud check was not approved.",
    });
    expect(harness.incidents.at(-1)).toMatchObject({ need: "result", recipientUserId: "reviewer-1" });
    expect(harness.auditLogger.entries.at(-1)).toMatchObject({ actorId: "owner-1", action: "agent.task.declined" });
  });

  it("does not email the reviewer about a decision they just made", async () => {
    const { harness, task } = await reachApproval("webhook");
    const before = harness.incidents.length;

    await harness.decline.execute({ taskId: task.id, userId: "reviewer-1" });

    expect(harness.latest().state).toBe("needs_result");
    expect(harness.incidents).toHaveLength(before);
  });

  it("needs a fresh approval if the agent is asked after all", async () => {
    const { harness, task } = await reachApproval("webhook");
    await harness.decline.execute({ taskId: task.id, userId: "reviewer-1" });

    await harness.retry.execute({ taskId: task.id, userId: "reviewer-1" });
    await harness.advance.execute();

    expect(harness.sent).toHaveLength(0);
    expect(harness.latest()).toMatchObject({ attempt: 2, state: "needs_approval" });
  });
});
