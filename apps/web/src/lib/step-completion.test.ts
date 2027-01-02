import { describe, expect, it } from "vitest";
import { completedStepIds, completionScore } from "./step-completion";

const message = (stepNodeId: string, confidence: number | null, stepCompleteConfidence: number | null | undefined = undefined) => ({
  role: "assistant",
  stepNodeId,
  confidence,
  aiPayload: stepCompleteConfidence === undefined ? null : { stepCompleteConfidence },
});

describe("completionScore", () => {
  it("counts an agent's result, which nothing scored, as complete", () => {
    expect(completionScore(message("a", null, null))).toBe(100);
  });

  it("does not count an ordinary message that was never scored", () => {
    expect(completionScore(message("a", null))).toBeNull();
    expect(completionScore({ role: "user", confidence: null, aiPayload: { stepCompleteConfidence: null } })).toBeNull();
  });
});

describe("completedStepIds", () => {
  it("ticks finished steps, in the order they finished", () => {
    const messages = [message("talk", 40), message("talk", 95), message("agent", null, null), message("unsure", 60)];

    expect(completedStepIds(messages, "next", [])).toEqual(["talk", "agent"]);
  });

  it("leaves out the current step and steps left behind by a rewind", () => {
    const messages = [message("agent", null, null), message("old", 95)];

    expect(completedStepIds(messages, "agent", ["old"])).toEqual([]);
  });
});
