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

  it.each(["ai_task", "email"])("refuses a chat turn on a step that runs by itself (%s)", async (type) => {
    const refusal = turnRefusalForNode({ type });
    expect(refusal?.status).toBe(409);
    expect(await refusal?.text()).toMatch(/runs by itself/i);
  });

  it("leaves other step types to their existing handling", () => {
    expect(turnRefusalForNode({ type: "mcp" })).toBeNull();
  });
});
