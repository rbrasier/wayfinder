import { describe, expect, it } from "vitest";
import { agentUnavailableReason, isValidAgentRequestTimeout, type RemoteAgent } from "./remote-agent";

const agent: RemoteAgent = {
  id: "agent-1",
  label: "Fraud check",
  cardUrl: "https://risk.example/.well-known/agent-card.json",
  description: null,
  classification: "internal",
  status: "active",
  requestTimeoutMs: 30_000,
  hasCredential: false,
  customHeaderNames: [],
  oauth: null,
  createdByUserId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("agentUnavailableReason", () => {
  it("lets an active agent run whether it is internal or external", () => {
    expect(agentUnavailableReason(agent)).toBeNull();
    const external: RemoteAgent = { ...agent, classification: "external" };
    expect(agentUnavailableReason(external)).toBeNull();
  });

  it("names a disabled agent and reports a missing one", () => {
    expect(agentUnavailableReason({ ...agent, status: "disabled" })).toContain("Fraud check");
    expect(agentUnavailableReason(null)).toContain("no longer registered");
  });
});

describe("isValidAgentRequestTimeout", () => {
  it("accepts whole milliseconds within the bounds only", () => {
    expect(isValidAgentRequestTimeout(1_000)).toBe(true);
    expect(isValidAgentRequestTimeout(120_000)).toBe(true);
    expect(isValidAgentRequestTimeout(999)).toBe(false);
    expect(isValidAgentRequestTimeout(120_001)).toBe(false);
    expect(isValidAgentRequestTimeout(2_000.5)).toBe(false);
  });
});
