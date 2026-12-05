import type { ProviderName } from "@wayfinder/domain";

type ProviderOptions = Record<string, Record<string, unknown>>;

// Recent Claude models reason on their own when a prompt looks hard, and that
// reasoning counts against the output budget and the clock. A call that only
// writes prose can turn it off. Only providers whose option is verified are
// mapped; anything else keeps the model's default rather than risk a rejected call.
// Bedrock's own reasoningConfig "disabled" is not forwarded by @ai-sdk/amazon-bedrock
// 3.0, so the Converse field is set directly.
export const reasoningProviderOptions = (
  reasoning: "off" | undefined,
  provider: ProviderName,
  model: string,
): ProviderOptions | undefined => {
  if (reasoning !== "off") return undefined;
  if (provider === "anthropic") return { anthropic: { thinking: { type: "disabled" } } };
  if (provider === "bedrock" && model.includes("anthropic.")) {
    return { bedrock: { additionalModelRequestFields: { thinking: { type: "disabled" } } } };
  }
  return undefined;
};
