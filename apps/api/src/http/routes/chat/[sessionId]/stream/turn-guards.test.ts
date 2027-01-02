import { describe, expect, it } from "vitest";
import { turnRefusalForNode } from "./turn-guards";

describe("turnRefusalForNode", () => {
  it("refuses a chat turn while the session waits at an approval step", async () => {
    const refusal = turnRefusalForNode({ type: "approval" });
    expect(refusal?.status).toBe(409);
    expect(await refusal?.text()).toMatch(/approval/i);
  });

  it("lets a conversational step take a turn", () => {
    expect(turnRefusalForNode({ type: "conversational" })).toBeNull();
  });

  it("leaves other step types to their existing handling", () => {
    expect(turnRefusalForNode({ type: "ai_task" })).toBeNull();
    expect(turnRefusalForNode({ type: "mcp" })).toBeNull();
  });
});
