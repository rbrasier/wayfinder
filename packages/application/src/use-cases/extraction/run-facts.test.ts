import { describe, expect, it } from "vitest";
import type { ExtractionField, ExtractionRecord } from "@wayfinder/domain";
import { runFacts } from "./run-facts";

const field = (key: string, label: string, options?: string[], multiple = false): ExtractionField => ({
  field: { key, label, type: "text", optional: false, raw: "", ...(options ? { options, multiple } : {}) },
  instruction: "",
  doneWhen: null,
});

const record = (label: string, values: Record<string, string>): ExtractionRecord => ({
  id: label,
  label,
  fields: Object.entries(values).map(([key, value]) => ({ key, value, confidence: 0.9, rationale: "" })),
  sourceDocumentIds: [],
});

describe("runFacts", () => {
  // Counted here rather than by the model, which miscounts a long digest.
  it("counts records, filled values and each option's records by name", () => {
    const fields = [
      field("regions", "Regions Served", ["North", "South", "East"], true),
      field("compliance", "Compliance", ["Met", "Met with conditions", "Not met"]),
      field("price", "Price"),
    ];
    const records = [
      record("Acme", { regions: "North, South", compliance: "Met", price: "$10" }),
      record("Globex", { regions: "South and East", compliance: "Met with conditions", price: "" }),
      record("Initech", { regions: "East", compliance: "Partly", price: "" }),
    ];

    const facts = runFacts(fields, records);

    expect(facts).toContain("Records: 3");
    expect(facts).toContain("  - North: 1 (Acme)");
    expect(facts).toContain("  - South: 2 (Acme; Globex)");
    expect(facts).toContain("  - East: 2 (Globex; Initech)");
    expect(facts).toContain("  - Met: 1 (Acme)");
    expect(facts).toContain("  - Not met: 0");
    expect(facts).toContain("  - another answer: 1 (Initech)");
    expect(facts).toContain("Price: given by 1 of 3");
  });

  it("does not split a single-choice answer that contains a separator word", () => {
    const facts = runFacts([field("compliance", "Compliance", ["Met", "Met with conditions"])], [record("Acme", { compliance: "Met with conditions" })]);

    expect(facts).toContain("  - Met with conditions: 1 (Acme)");
    expect(facts).toContain("  - Met: 0");
  });

  // An option whose own name contains a separator word was split apart and
  // counted as "another answer", and the narrative quoted that count.
  it("counts a multiple-choice option whose name contains \"and\" as that option", () => {
    const fields = [field("units", "Units", ["Research and Development", "Sales", "Operations"], true)];
    const records = [
      record("Acme", { units: "Research and Development and Sales" }),
      record("Globex", { units: "research and development; Operations" }),
      record("Initech", { units: "Sales, Marketing" }),
    ];

    const facts = runFacts(fields, records);

    expect(facts).toContain("  - Research and Development: 2 (Acme; Globex)");
    expect(facts).toContain("  - Sales: 2 (Acme; Initech)");
    expect(facts).toContain("  - Operations: 1 (Globex)");
    expect(facts).toContain("  - another answer: 1 (Initech)");
  });

  it("does not match an option inside a longer word", () => {
    const facts = runFacts([field("regions", "Regions", ["East"], true)], [record("Acme", { regions: "Eastern Europe" })]);

    expect(facts).toContain("  - East: 0");
    expect(facts).toContain("  - another answer: 1 (Acme)");
  });
});
