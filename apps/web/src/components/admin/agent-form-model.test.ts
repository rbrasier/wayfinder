import { describe, expect, it } from "vitest";
import { agentChangeFrom, agentFormFrom, agentTestSummary, type SavedAgent } from "./agent-form-model";

const saved: SavedAgent = {
  label: "Fraud check",
  cardUrl: "https://agent.test/.well-known/agent-card.json",
  description: null,
  classification: "internal",
  requestTimeoutMs: 45_000,
  hasCredential: true,
  oauth: null,
};

describe("agentFormFrom", () => {
  it("starts a new agent as external, so an unlabelled one is marked as the riskier kind", () => {
    expect(agentFormFrom(null)).toMatchObject({ classification: "external", timeoutSeconds: "30", signInMethod: "none" });
  });

  it("opens a saved agent without its secret", () => {
    const form = agentFormFrom(saved);

    expect(form).toMatchObject({ label: "Fraud check", timeoutSeconds: "45", signInMethod: "bearer" });
    expect(form.signIn.token).toBe("");
  });
});

describe("agentChangeFrom", () => {
  it("keeps the saved token and headers when they are left blank", () => {
    const { change } = agentChangeFrom({ ...agentFormFrom(saved), label: " Fraud check 2 " }, saved);

    expect(change).toEqual({
      label: "Fraud check 2",
      cardUrl: saved.cardUrl,
      description: null,
      classification: "internal",
      requestTimeoutMs: 45_000,
    });
  });

  it("names the first thing to fix", () => {
    const form = agentFormFrom(null);

    expect(agentChangeFrom(form, null).problem).toMatch(/name/);
    expect(agentChangeFrom({ ...form, label: "A" }, null).problem).toMatch(/Agent Card/);
    const complete = { ...form, label: "A", cardUrl: "https://a.test" };
    expect(agentChangeFrom({ ...complete, timeoutSeconds: "soon" }, null).problem).toMatch(/timeout/);
    expect(agentChangeFrom({ ...complete, signInMethod: "bearer" }, null).problem).toMatch(/token/);
    expect(agentChangeFrom({ ...complete, customHeaders: "nonsense" }, null).problem).toMatch(/nonsense/);
    expect(agentChangeFrom(complete, null).problem).toBeNull();
  });
});

describe("agentTestSummary", () => {
  it("says which agent answered and what it can do", () => {
    expect(agentTestSummary({ name: "Risk bot", skills: [{ name: "Score" }, { name: "Explain" }] })).toBe(
      'Reached "Risk bot" — Score, Explain',
    );
    expect(agentTestSummary({ name: "Risk bot", skills: [] })).toBe('Reached "Risk bot"');
  });
});
