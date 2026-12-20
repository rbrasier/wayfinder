import { describe, expect, it } from "vitest";
import { buildExtractionResultSchema, fieldProposalSchema, fileGroupingSchema } from "./extraction";

const validField = {
  label: "Supplier Name",
  annotation: "Supplier Name (text)",
  instruction: "The legal name of the supplier, usually on the cover page.",
};

describe("fieldProposalSchema", () => {
  it("accepts a well-formed proposal", () => {
    const result = fieldProposalSchema.safeParse({ fields: [validField] });

    expect(result.success).toBe(true);
    expect(result.data?.fields).toHaveLength(1);
    expect(result.data?.fields.at(0)?.annotation).toBe("Supplier Name (text)");
  });

  it("accepts an empty field list, which is how a proposer says it found nothing", () => {
    const result = fieldProposalSchema.safeParse({ fields: [] });

    expect(result.success).toBe(true);
  });

  it("rejects a field with an empty label", () => {
    const result = fieldProposalSchema.safeParse({ fields: [{ ...validField, label: "" }] });

    expect(result.success).toBe(false);
  });

  it("rejects a field with an empty instruction", () => {
    const result = fieldProposalSchema.safeParse({ fields: [{ ...validField, instruction: "" }] });

    expect(result.success).toBe(false);
  });

  it("rejects a field with an empty annotation", () => {
    const result = fieldProposalSchema.safeParse({ fields: [{ ...validField, annotation: "" }] });

    expect(result.success).toBe(false);
  });

  it("rejects a proposal that is not shaped as a fields object", () => {
    expect(fieldProposalSchema.safeParse([validField]).success).toBe(false);
  });
});

const field = (overrides: Record<string, unknown> = {}) => ({
  value: "Acme Pty Ltd",
  confidence: 90,
  rationale: "Cover page.",
  ...overrides,
});

describe("buildExtractionResultSchema", () => {
  const schema = buildExtractionResultSchema(["supplier"]);

  it("rounds a fractional 0-100 confidence instead of rejecting the record", () => {
    const parsed = schema.safeParse({ supplier: field({ confidence: 87.5 }) });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.supplier?.confidence).toBe(88);
  });

  it("scales a 0-1 confidence onto the 0-100 band", () => {
    const parsed = schema.safeParse({ supplier: field({ confidence: 0.85 }) });

    expect(parsed.data?.supplier?.confidence).toBe(85);
  });

  it("clamps an out-of-range confidence", () => {
    expect(schema.safeParse({ supplier: field({ confidence: 140 }) }).data?.supplier?.confidence).toBe(100);
    expect(schema.safeParse({ supplier: field({ confidence: -5 }) }).data?.supplier?.confidence).toBe(0);
  });

  it("keeps whole-number confidences, including 1, unchanged", () => {
    expect(schema.safeParse({ supplier: field({ confidence: 1 }) }).data?.supplier?.confidence).toBe(1);
    expect(schema.safeParse({ supplier: field({ confidence: 72 }) }).data?.supplier?.confidence).toBe(72);
  });

  it("treats a null sourceRef as no reference instead of rejecting the record", () => {
    const parsed = schema.safeParse({ supplier: field({ sourceRef: null }) });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.supplier?.sourceRef).toBeUndefined();
  });

  // Seen in practice: one slip in a 15-field reply threw
  // away the whole record.
  it("wraps a bare value as a field the reviewer must check", () => {
    for (const bare of ["Met", 203040, true]) {
      const parsed = schema.safeParse({ supplier: bare });

      expect(parsed.success).toBe(true);
      expect(parsed.data?.supplier?.value).toBe(String(bare));
      expect(parsed.data?.supplier?.confidence).toBe(50);
      expect(parsed.data?.supplier?.rationale).toMatch(/without/);
      expect(parsed.data?.supplier?.sourceRef).toBeUndefined();
    }
  });

  it("joins a list value into text", () => {
    const parsed = schema.safeParse({ supplier: field({ value: ["North", "South"] }) });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.supplier?.value).toBe("North, South");
  });

  it("treats an incomplete sourceRef as no reference instead of rejecting the record", () => {
    for (const sourceRef of [{}, { document: "a.pdf", locator: "p2" }, { document: "a.pdf", locator: "", quote: "x" }]) {
      const parsed = schema.safeParse({ supplier: field({ sourceRef }) });

      expect(parsed.success).toBe(true);
      expect(parsed.data?.supplier?.sourceRef).toBeUndefined();
    }
  });

  it("keeps a complete sourceRef", () => {
    const sourceRef = { document: "a.pdf", locator: "p2", quote: "Acme Pty Ltd" };
    expect(schema.safeParse({ supplier: field({ sourceRef }) }).data?.supplier?.sourceRef).toEqual(sourceRef);
  });

  it("still rejects a field object with no value", () => {
    expect(schema.safeParse({ supplier: { confidence: 80, rationale: "x" } }).success).toBe(false);
  });

  it("accepts a field entry the model sent as a JSON string", () => {
    const parsed = schema.safeParse({ supplier: JSON.stringify(field()) });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.supplier?.value).toBe("Acme Pty Ltd");
  });

  // A model can send the whole entry as JSON text, one closing brace short;
  // it must be read as the entry, not stored as that text.
  const truncatedEntry =
    '{"value":"$4,200.00","confidence":90,"rationale":"Stated in the pricing section.",' +
    '"sourceRef":{"document":"Quote.pdf","locator":"Section 3 Pricing","quote":"Annual licence\\n$4,200.00"}';

  it("unwraps an entry sent as JSON text that is missing its closing brace", () => {
    const parsed = schema.safeParse({ supplier: truncatedEntry });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.supplier?.value).toBe("$4,200.00");
    expect(parsed.data?.supplier?.confidence).toBe(90);
    expect(parsed.data?.supplier?.rationale).toBe("Stated in the pricing section.");
    expect(parsed.data?.supplier?.sourceRef?.locator).toBe("Section 3 Pricing");
  });

  it("unwraps a value that is itself a whole entry in JSON text", () => {
    const parsed = schema.safeParse({ supplier: field({ value: truncatedEntry, confidence: 50 }) });

    expect(parsed.data?.supplier?.value).toBe("$4,200.00");
    expect(parsed.data?.supplier?.confidence).toBe(90);
  });

  it("leaves text that only looks like JSON as the value", () => {
    for (const value of ['{"note": "no value key"}', "{braces} in prose", '{"value": "unterminated']) {
      const parsed = schema.safeParse({ supplier: field({ value }) });

      expect(parsed.data?.supplier?.value).toBe(value);
    }
  });
});

describe("fileGroupingSchema", () => {
  it("accepts fileIds the model sent as a JSON string", () => {
    const parsed = fileGroupingSchema.safeParse({
      records: [{ label: "Acme", fileIds: JSON.stringify(["f1", "f2"]) }],
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.records[0]?.fileIds).toEqual(["f1", "f2"]);
  });

  it("accepts a records array the model sent as a JSON string", () => {
    const parsed = fileGroupingSchema.safeParse({
      records: JSON.stringify([{ label: "Acme", fileIds: ["f1"] }]),
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.records).toEqual([{ label: "Acme", fileIds: ["f1"] }]);
  });

  it("still rejects a string that is not JSON", () => {
    expect(fileGroupingSchema.safeParse({ records: [{ label: "Acme", fileIds: "f1, f2" }] }).success).toBe(false);
  });
});
