import { describe, expect, it } from "vitest";
import { domainError, err, ok } from "@wayfinder/domain";
import { answering, buildAgentTaskHarness, reporting } from "./__fixtures__/agent-task-harness";

describe("AdvanceAgentTasks — sending", () => {
  it("sends the request once, recording the message id before it goes", async () => {
    const harness = buildAgentTaskHarness();

    const task = await harness.reach(ok(reporting("working")));

    expect(harness.sent).toHaveLength(1);
    expect(harness.sent[0]).toMatchObject({ messageId: task.outboundMessageId, taskId: null });
    expect(harness.sent[0]!.text).toContain("Score the fraud risk.");
    expect(harness.sent[0]!.data).toMatchObject({ inputs: { customer: "Acme", amount: "5000" } });
    expect(task).toMatchObject({ state: "working", remoteTaskId: "remote-1", remoteContextId: "ctx-1", claimedAt: null });
    expect(harness.changed).toContain("session-1");
  });

  it("polls a working task rather than sending again", async () => {
    const harness = buildAgentTaskHarness();
    await harness.reach(ok(reporting("working")));

    await harness.advance.execute();

    expect(harness.sent).toHaveLength(1);
    expect(harness.polled).toEqual(["remote-1"]);
  });

  it("never re-sends a message a dead worker may already have sent", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();
    harness.agentTasks.add({ ...harness.latest(), state: "sending" });

    await harness.advance.execute();

    expect(harness.sent).toHaveLength(0);
    expect(harness.latest()).toMatchObject({ state: "needs_result", awaitingUserId: "reviewer-1" });
    expect(harness.latest().failureReason).toContain("not sent again");
  });

  it("asks the reviewer when a send fails, since it may still have arrived", async () => {
    const harness = buildAgentTaskHarness();

    const task = await harness.reach(err(domainError("INFRA_FAILURE", "It did not answer.")));

    expect(task).toMatchObject({ state: "needs_result", failureReason: "It did not answer." });
    expect(harness.session().pendingExecutions[task.correlationId]).toBeDefined();
  });

  it("keeps trying after a failed poll", async () => {
    const harness = buildAgentTaskHarness();
    await harness.reach(ok(reporting("working")));
    harness.replies.push(err(domainError("INFRA_FAILURE", "down")));

    await harness.advance.execute();

    expect(harness.latest()).toMatchObject({ state: "working", claimedAt: null, lastPolledAt: harness.clock.now });
  });

  it("sends nothing once the agent is disabled, and asks the reviewer", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();
    harness.agent.current = { ...harness.agent.current!, status: "disabled" };

    await harness.advance.execute();

    expect(harness.sent).toHaveLength(0);
    expect(harness.latest()).toMatchObject({ state: "needs_result", failureReason: 'The agent "Fraud check" is disabled.' });
  });
});

describe("AdvanceAgentTasks — agents switched off", () => {
  it("sends nothing and asks the reviewer", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();
    harness.agentUse.enabled = ok(false);

    await harness.advance.execute();

    expect(harness.sent).toHaveLength(0);
    expect(harness.latest()).toMatchObject({
      state: "needs_result",
      failureReason: expect.stringContaining("switched off"),
    });
  });

  it("stops checking on a task the agent already has", async () => {
    const harness = buildAgentTaskHarness();
    await harness.reach(ok(reporting("working")));
    harness.clock.now = new Date("2026-01-01T10:01:00Z");
    harness.agentUse.enabled = ok(false);

    await harness.advance.execute();

    expect(harness.polled).toHaveLength(0);
    expect(harness.latest().state).toBe("needs_result");
  });

  it("does not contact the agent to cancel a task whose run moved on", async () => {
    const harness = buildAgentTaskHarness();
    await harness.reach(ok(reporting("working")));
    harness.clock.now = new Date("2026-01-01T10:01:00Z");
    harness.updateSession({ status: "cancelled" });
    harness.agentUse.enabled = ok(false);

    await harness.advance.execute();

    expect(harness.cancelled).toHaveLength(0);
    expect(harness.latest().state).toBe("stopped");
  });

  it("leaves the task as it was when the switch cannot be read", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();
    harness.agentUse.enabled = err(domainError("INFRA_FAILURE", "down"));

    await harness.advance.execute();

    expect(harness.sent).toHaveLength(0);
    expect(harness.latest().state).toBe("queued");
  });
});

describe("AdvanceAgentTasks — answers", () => {
  it("stores the agent's answer unchanged, credits it, and moves the run on", async () => {
    const harness = buildAgentTaskHarness();

    const task = await harness.reach(ok(answering({ score: 82, note: " as given " })));

    expect(task).toMatchObject({ state: "succeeded", awaitingUserId: null });
    const suppliedBy = {
      kind: "agent",
      agentId: "agent-1",
      agentName: "Fraud check",
      classification: "external",
      taskId: "remote-1",
    };
    expect(harness.stepOutputs.rows[0]!.fields).toEqual([
      expect.objectContaining({ key: "score", value: "82", suppliedBy }),
      expect.objectContaining({ key: "note", value: " as given ", suppliedBy }),
    ]);
    const message = harness.messages.rows[0]!;
    expect(message).toMatchObject({ stepNodeId: "node-ai", confidence: null });
    expect(message.aiPayload?.contextGathered[0]).toEqual({ key: "Score", value: "82", suppliedByAgent: "Fraud check" });
    expect(harness.stepOutputs.rows[0]!.messageId).toBe(message.id);
    expect(harness.session().pendingExecutions).toEqual({});
    expect(harness.continued).toEqual(["session-1"]);
  });

  it("sends an incomplete answer to the reviewer, keeping what the agent said", async () => {
    const harness = buildAgentTaskHarness();

    const task = await harness.reach(ok(answering({ note: "no score" })));

    expect(task.state).toBe("needs_result");
    expect(task.failureReason).toContain("Score");
    expect(task.exchange.at(-1)).toMatchObject({ from: "agent", text: expect.stringContaining("no score") });
    expect(harness.stepOutputs.rows).toHaveLength(0);
    expect(harness.incidents[0]).toMatchObject({ kind: "agent_task_needs_person", need: "result", recipientUserId: "reviewer-1" });
  });

  it("gives a refusal's own words as the reason", async () => {
    const harness = buildAgentTaskHarness();

    const task = await harness.reach(ok(reporting("failed", "Not our customer.")));

    expect(task).toMatchObject({ state: "needs_result", failureReason: "Not our customer." });
  });

  it("moves the run on later when it was busy or the process stopped, without asking the agent again", async () => {
    const harness = buildAgentTaskHarness();
    await harness.reach(ok(answering({ score: "1" })));

    await harness.advance.execute();

    expect(harness.continued).toEqual(["session-1", "session-1"]);
    expect(harness.sent).toHaveLength(1);
    expect(harness.latest().consumedAt).toBeNull();
  });

  it.each([
    ["moved to another step", { currentNodeId: "node-next" }],
    ["parked at a fork", { awaitingConfirmationNodeId: "node-ai" }],
    ["finished", { status: "complete" as const }],
  ])("closes the attempt when the run has %s", async (_name, patch) => {
    const harness = buildAgentTaskHarness();
    await harness.reach(ok(answering({ score: "1" })));
    harness.updateSession(patch);

    await harness.advance.execute();

    expect(harness.latest().consumedAt).toEqual(harness.clock.now);
    expect(harness.continued).toHaveLength(1);
  });
});

describe("AdvanceAgentTasks — questions", () => {
  it("asks the person the step was started for in a manual run", async () => {
    const harness = buildAgentTaskHarness({ origin: "manual" });

    const task = await harness.reach(ok(reporting("needs_reply", "Which country?")));

    expect(task).toMatchObject({ state: "needs_reply", awaitingUserId: "owner-1", waitingSince: harness.clock.now });
    expect(task.exchange.at(-1)).toMatchObject({ from: "agent", text: "Which country?" });
    expect(harness.incidents[0]).toMatchObject({ need: "reply", recipientUserId: "owner-1" });
  });

  it("asks the reviewer in an unattended run", async () => {
    const harness = buildAgentTaskHarness({ origin: "webhook" });

    const task = await harness.reach(ok(reporting("needs_reply", "Which country?")));

    expect(task.awaitingUserId).toBe("reviewer-1");
  });

  it("sends the reply word for word on the same task, and does not count the wait against the agent", async () => {
    const harness = buildAgentTaskHarness({ origin: "manual" });
    const task = await harness.reach(ok(reporting("needs_reply", "Which country?")));
    harness.clock.now = new Date("2026-01-01T15:00:00Z");

    await harness.reply.execute({ taskId: task.id, userId: "owner-1", text: "  GB, please " });
    harness.replies.push(ok(answering({ score: "5" })));
    await harness.advance.execute();

    expect(harness.sent[1]).toMatchObject({ text: "  GB, please ", data: null, taskId: "remote-1", contextId: "ctx-1" });
    expect(harness.latest()).toMatchObject({ state: "succeeded", deadlineAt: new Date("2026-01-01T16:00:00Z") });
  });

  it("leaves a task waiting for a person alone", async () => {
    const harness = buildAgentTaskHarness();
    await harness.reach(ok(reporting("needs_reply", "Which country?")));

    await harness.advance.execute();

    expect(harness.latest().state).toBe("needs_reply");
    expect(harness.incidents).toHaveLength(1);
  });
});

describe("AdvanceAgentTasks — giving up", () => {
  it("cancels at the agent and asks the reviewer once the time limit passes", async () => {
    const harness = buildAgentTaskHarness();
    await harness.reach(ok(reporting("working")));
    harness.clock.now = new Date("2026-01-01T11:00:00Z");

    await harness.advance.execute();

    expect(harness.cancelled).toEqual(["remote-1"]);
    expect(harness.latest()).toMatchObject({
      state: "needs_result",
      failureReason: "Fraud check did not finish within the time limit.",
    });
  });

  it.each([
    ["cancelled", { status: "cancelled" as const }],
    ["rewound", { currentNodeId: "node-earlier" }],
  ])("stops the task and tells the agent when the session is %s", async (_name, patch) => {
    const harness = buildAgentTaskHarness();
    await harness.reach(ok(reporting("working")));
    harness.updateSession(patch);

    await harness.advance.execute();

    expect(harness.cancelled).toEqual(["remote-1"]);
    expect(harness.latest()).toMatchObject({ state: "stopped", finishedAt: harness.clock.now });
    expect(harness.session().pendingExecutions).toEqual({});
  });
});

describe("AdvanceAgentTasks — claiming", () => {
  it("works a single named task", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();

    const worked = await harness.advance.executeOne(harness.latest().id);

    expect(worked.data).toEqual({ worked: 1 });
    expect(harness.sent).toHaveLength(1);
  });

  it("does nothing for a task another worker holds", async () => {
    const harness = buildAgentTaskHarness();
    await harness.startStep();
    harness.agentTasks.add({ ...harness.latest(), claimedAt: new Date() });

    expect((await harness.advance.executeOne(harness.latest().id)).data).toEqual({ worked: 0 });
    expect(harness.sent).toHaveLength(0);
  });
});
