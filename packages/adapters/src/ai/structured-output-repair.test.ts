import { describe, expect, it } from "vitest";
import { repairStructuredOutput, unwrapToolEnvelope } from "./structured-output-repair";

describe("unwrapToolEnvelope", () => {
  it("unwraps an object the model nested under 'parameters'", async () => {
    const text = JSON.stringify({ parameters: { confidence: 72, missingInformation: [] } });
    expect(await unwrapToolEnvelope({ text })).toBe(JSON.stringify({ confidence: 72, missingInformation: [] }));
  });

  it("unwraps the other envelope names Claude has been seen to use", async () => {
    for (const key of ["input", "arguments", "properties"]) {
      expect(await unwrapToolEnvelope({ text: JSON.stringify({ [key]: { a: 1 } }) })).toBe('{"a":1}');
    }
  });

  it("leaves an object with more than one key alone", async () => {
    expect(await unwrapToolEnvelope({ text: JSON.stringify({ parameters: { a: 1 }, b: 2 }) })).toBeNull();
  });

  it("leaves a single-key object alone when the key is a real field, not an envelope", async () => {
    expect(await unwrapToolEnvelope({ text: JSON.stringify({ fields: { a: 1 } }) })).toBeNull();
  });

  it("leaves an envelope whose value is not an object alone", async () => {
    expect(await unwrapToolEnvelope({ text: JSON.stringify({ parameters: "x" }) })).toBeNull();
    expect(await unwrapToolEnvelope({ text: JSON.stringify({ parameters: [1, 2] }) })).toBeNull();
  });

  it("returns null for text that is not JSON", async () => {
    expect(await unwrapToolEnvelope({ text: "not json" })).toBeNull();
  });
});

describe("generateObject with unwrapToolEnvelope", () => {
  it("recovers the object when the model nests it under 'parameters'", async () => {
    const { generateObject } = await import("ai");
    const { MockLanguageModelV2 } = await import("ai/test");
    const { z } = await import("zod");
    const model = new MockLanguageModelV2({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify({ parameters: { confidence: 72, rationale: "ok" } }) }],
        finishReason: "stop",
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        warnings: [],
      }),
    });
    const result = await generateObject({
      model,
      schema: z.object({ confidence: z.number(), rationale: z.string() }),
      prompt: "grade",
      experimental_repairText: unwrapToolEnvelope,
    });
    expect(result.object).toEqual({ confidence: 72, rationale: "ok" });
  });
});

describe("generateObject with coercion of scalars to strings", () => {
  it("turns a number the schema wants as text into a string (a document version of 0.1)", async () => {
    const { generateObject } = await import("ai");
    const { MockLanguageModelV2 } = await import("ai/test");
    const { z } = await import("zod");
    const model = new MockLanguageModelV2({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify({ document_version: 0.1, approved: true, rows: [{ n: 3 }] }) }],
        finishReason: "stop",
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        warnings: [],
      }),
    });
    const result = await generateObject({
      model,
      schema: z.object({
        document_version: z.union([z.string(), z.array(z.string())]),
        approved: z.string(),
        rows: z.array(z.object({ n: z.string() })),
      }),
      prompt: "fill",
      experimental_repairText: repairStructuredOutput,
    });
    expect(result.object).toEqual({ document_version: "0.1", approved: "true", rows: [{ n: "3" }] });
  });

  it("leaves output alone when no issue is a scalar-where-text-was-expected", async () => {
    const { TypeValidationError } = await import("ai");
    const { z } = await import("zod");
    const parsed = z.object({ a: z.number() }).safeParse({ a: "x" });
    const error = new TypeValidationError({ value: { a: "x" }, cause: parsed.error });
    expect(await repairStructuredOutput({ text: '{"a":"x"}', error })).toBeNull();
  });
});

describe("repairs seen on a long document template", () => {
  it("unwraps a 'json' envelope", async () => {
    expect(await unwrapToolEnvelope({ text: JSON.stringify({ json: { a: 1 } }) })).toBe('{"a":1}');
  });

  it("coerces numbers inside list rows when a union's list alternative is the near miss", async () => {
    const { generateObject } = await import("ai");
    const { MockLanguageModelV2 } = await import("ai/test");
    const { z } = await import("zod");
    const model = new MockLanguageModelV2({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify({ criteria: [{ name: "C1", weight: 10 }, { name: "C2", weight: 25 }] }) }],
        finishReason: "stop",
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        warnings: [],
      }),
    });
    const row = z.object({ name: z.string(), weight: z.string() });
    const result = await generateObject({
      model,
      schema: z.object({ criteria: z.union([z.string(), z.array(row)]) }),
      prompt: "fill",
      experimental_repairText: repairStructuredOutput,
    });
    expect(result.object).toEqual({ criteria: [{ name: "C1", weight: "10" }, { name: "C2", weight: "25" }] });
  });
});
