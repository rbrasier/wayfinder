import { describe, expect, it } from "vitest";
import {
  agentDetailsFrom,
  agentRegistrationFrom,
  agentTestSummary,
  EMPTY_AGENT_FORM,
  hasAgentDetails,
} from "./agent-form-model";

const complete = { ...EMPTY_AGENT_FORM, label: " Fraud check ", cardUrl: " https://agent.test/card.json " };

describe("registering an agent", () => {
  it("starts as external, so an unlabelled one is marked as the riskier kind", () => {
    expect(EMPTY_AGENT_FORM.classification).toBe("external");
  });

  it("needs a label and an address", () => {
    expect(hasAgentDetails(complete)).toBe(true);
    expect(hasAgentDetails({ ...complete, label: " " })).toBe(false);
    expect(hasAgentDetails({ ...complete, cardUrl: "" })).toBe(false);
  });

  it("sends the details, timeout and sign-in", () => {
    const form = { ...complete, signInMethod: "bearer" as const, signIn: { ...complete.signIn, token: "secret" } };

    expect(agentRegistrationFrom(form).registration).toEqual({
      label: "Fraud check",
      cardUrl: "https://agent.test/card.json",
      description: null,
      classification: "external",
      requestTimeoutMs: 30_000,
      bearerToken: "secret",
    });
  });

  it("names the first thing to fix", () => {
    expect(agentRegistrationFrom({ ...complete, timeoutSeconds: "soon" }).problem).toMatch(/timeout/);
    expect(agentRegistrationFrom({ ...complete, signInMethod: "bearer" }).problem).toMatch(/token/);
    expect(agentRegistrationFrom({ ...complete, customHeaders: "nonsense" }).problem).toMatch(/nonsense/);
  });
});

describe("agentDetailsFrom", () => {
  it("clears a description that was emptied", () => {
    expect(agentDetailsFrom({ label: "A", cardUrl: "https://a.test", description: " " }).description).toBeNull();
  });
});

describe("agentTestSummary", () => {
  it("says which agent answered and what it can do", () => {
    expect(agentTestSummary({ name: "Risk bot", skills: [{ name: "Score" }, { name: "Explain" }] })).toBe(
      "OK — Risk bot: Score, Explain",
    );
    expect(agentTestSummary({ name: "Risk bot", skills: [] })).toBe("OK — Risk bot");
  });
});
