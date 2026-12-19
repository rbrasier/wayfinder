import { describe, expect, it } from "vitest";
import { reasoningProviderOptions } from "./reasoning-options";

describe("reasoningProviderOptions", () => {
  // A long summary prompt can spend the whole output budget reasoning and
  // return only a few lines of text; with thinking off the budget goes to prose.
  it("turns thinking off for an Anthropic model on Bedrock", () => {
    expect(reasoningProviderOptions("off", "bedrock", "anthropic.claude-sonnet-5")).toEqual({
      bedrock: { additionalModelRequestFields: { thinking: { type: "disabled" } } },
    });
  });

  it("turns thinking off on the Anthropic API", () => {
    expect(reasoningProviderOptions("off", "anthropic", "claude-sonnet-5")).toEqual({
      anthropic: { thinking: { type: "disabled" } },
    });
  });

  it("sends nothing a model would not understand", () => {
    expect(reasoningProviderOptions("off", "bedrock", "amazon.nova-pro-v1:0")).toBeUndefined();
    expect(reasoningProviderOptions("off", "openai", "gpt-x")).toBeUndefined();
    expect(reasoningProviderOptions("off", "mistral", "mistral-large")).toBeUndefined();
  });

  it("leaves the model's default when the caller does not ask", () => {
    expect(reasoningProviderOptions(undefined, "bedrock", "anthropic.claude-sonnet-5")).toBeUndefined();
  });
});
