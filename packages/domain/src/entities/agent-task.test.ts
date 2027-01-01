import { describe, expect, it } from "vitest";
import {
  agentRequestData,
  agentRequestText,
  deadlineAfterWait,
  isAgentTaskOpen,
  isAgentTaskWaitingOnPerson,
  type AgentTaskRequest,
  type AgentTaskState,
} from "./agent-task";

const states: AgentTaskState[] = [
  "queued", "sending", "working", "needs_approval", "needs_reply", "needs_result", "succeeded", "retried", "stopped",
];

describe("agent task states", () => {
  it("counts a task as open until it succeeds, is retried or is stopped", () => {
    expect(states.filter(isAgentTaskOpen)).toEqual([
      "queued", "sending", "working", "needs_approval", "needs_reply", "needs_result",
    ]);
  });

  it("waits on a person for an approval, a reply or a result", () => {
    expect(states.filter(isAgentTaskWaitingOnPerson)).toEqual(["needs_approval", "needs_reply", "needs_result"]);
  });
});

describe("deadlineAfterWait", () => {
  it("gives back the time spent waiting on a person", () => {
    const deadline = deadlineAfterWait(
      { deadlineAt: new Date("2026-01-01T10:00:00Z"), waitingSince: new Date("2026-01-01T09:30:00Z") },
      new Date("2026-01-01T12:30:00Z"),
    );

    expect(deadline).toEqual(new Date("2026-01-01T13:00:00Z"));
  });

  it("leaves the deadline alone when nobody was waited on", () => {
    const deadlineAt = new Date("2026-01-01T10:00:00Z");
    expect(deadlineAfterWait({ deadlineAt, waitingSince: null }, new Date())).toEqual(deadlineAt);
  });
});

describe("the request an agent receives", () => {
  const request: AgentTaskRequest = {
    instruction: "Check this customer for fraud.",
    inputs: [{ key: "customer", label: "Customer", value: "Acme" }],
    outputFields: [
      { key: "risk", label: "Risk", type: "text", options: ["Low", "High"], optional: false, raw: "Risk" },
      {
        key: "matches",
        label: "Matches",
        type: "group",
        optional: true,
        itemFields: [{ key: "name", label: "Name", type: "text", optional: false, raw: "Name" }],
        raw: "Matches",
      },
    ],
  };

  it("says everything in text for an agent that reads only prose", () => {
    const text = agentRequestText(request);

    expect(text).toContain("Check this customer for fraud.");
    expect(text).toContain("Customer: Acme");
    expect(text).toContain("risk");
    expect(text).toContain("Low, High");
  });

  it("carries the same content as data, and nothing else", () => {
    expect(agentRequestData(request)).toEqual({
      instruction: "Check this customer for fraud.",
      inputs: { customer: "Acme" },
      outputFields: [
        { key: "risk", label: "Risk", type: "text", required: true, options: ["Low", "High"] },
        {
          key: "matches",
          label: "Matches",
          type: "group",
          required: false,
          itemFields: [{ key: "name", label: "Name", type: "text", required: true }],
        },
      ],
    });
  });
});
