import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { agentTaskDueCondition } from "./drizzle-agent-task-repository";

// The claim runs against a live database, so what makes a task due is locked in
// here: anything wrongly included could message an agent twice.
describe("agentTaskDueCondition", () => {
  const window = {
    now: new Date("2026-01-01T10:00:00Z"),
    polledBefore: new Date("2026-01-01T09:59:55Z"),
    claimExpiredBefore: new Date("2026-01-01T09:55:00Z"),
  };
  const { sql, params } = new PgDialect().sqlToQuery(agentTaskDueCondition(window));

  it("leaves a task with a live claim alone", () => {
    expect(sql).toMatch(/"claimed_at" IS NULL OR "job_agent_tasks"\."claimed_at" < \$1/);
    expect(params[0]).toBe("2026-01-01T09:55:00.000Z");
  });

  it("polls a working task only after the minimum gap", () => {
    expect(sql).toContain("= 'working'");
    expect(params[1]).toBe("2026-01-01T09:59:55.000Z");
  });

  it("finds a finished task the run has not moved past, and one whose session moved on", () => {
    expect(sql).toMatch(/= 'succeeded' AND "job_agent_tasks"\."consumed_at" IS NULL/);
    expect(sql).toMatch(/IN \('working', 'needs_approval', 'needs_reply', 'needs_result'\) AND EXISTS/);
  });
});
