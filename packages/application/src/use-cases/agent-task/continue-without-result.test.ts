import { describe, expect, it } from "vitest";
import { ok } from "@wayfinder/domain";
import { agentTaskConfig, buildAgentTaskHarness, reporting } from "./__fixtures__/agent-task-harness";

const reviewer = "reviewer-1";
const allowed = agentTaskConfig({
  performer: { kind: "agent", agentId: "agent-1", timeLimitMinutes: 60, allowsNoResult: true },
});

const failedTask = async (config = allowed) => {
  const harness = buildAgentTaskHarness({}, config);
  const task = await harness.reach(ok(reporting("failed", "Not our customer.")));
  return { harness, task };
};

describe("ContinueWithoutResult", () => {
  it("leaves the fields blank, records who and why, and moves the run on", async () => {
    const { harness, task } = await failedTask();

    const continued = await harness.continueWithout.execute({ taskId: task.id, userId: reviewer, reason: " Agent is down " });
    await harness.advance.execute();

    expect(continued.error).toBeUndefined();
    expect(harness.latest().state).toBe("succeeded");
    const suppliedBy = { kind: "person", userId: reviewer, noResultReason: "Agent is down" };
    expect(harness.stepOutputs.rows[0]!.fields).toEqual([
      expect.objectContaining({ key: "score", value: "", suppliedBy }),
      expect.objectContaining({ key: "note", value: "", suppliedBy }),
    ]);
    expect(harness.messages.rows[0]!.content).toContain("Agent is down");
    expect(harness.auditLogger.entries.at(-1)).toMatchObject({
      actorId: reviewer,
      action: "agent.task.continued_without_result",
      metadata: { reason: "Agent is down", failureReason: "Not our customer." },
    });
    expect(harness.continued).toEqual(["session-1"]);
  });

  it("is refused unless the author allowed it on the step", async () => {
    const { harness, task } = await failedTask(agentTaskConfig());

    const refused = await harness.continueWithout.execute({ taskId: task.id, userId: reviewer, reason: "Agent is down" });

    expect(refused.error?.code).toBe("VALIDATION_FAILED");
    expect(harness.latest()).toEqual(task);
  });

  it("needs a reason, and the person the task waits for", async () => {
    const { harness, task } = await failedTask();

    const blank = await harness.continueWithout.execute({ taskId: task.id, userId: reviewer, reason: "  " });
    const other = await harness.continueWithout.execute({ taskId: task.id, userId: "owner-1", reason: "x" });

    expect(blank.error?.code).toBe("VALIDATION_FAILED");
    expect(other.error?.code).toBe("FORBIDDEN");
    expect(harness.latest().state).toBe("needs_result");
  });
});
