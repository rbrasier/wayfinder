import { describe, expect, it } from "vitest";
import type { StepOutputField, TemplateField } from "@wayfinder/domain";
import { buildStepResult, isResultStepType, stepOutcomeOf } from "./step-result";

const field = (key: string, value: string, extra: Partial<StepOutputField> = {}): StepOutputField => ({
  key,
  label: key.toUpperCase(),
  type: "text",
  value,
  ...extra,
});

const requestFields: TemplateField[] = [
  { key: "respondent_reg", label: "Registration number as stated", type: "text", optional: false, raw: "Registration number as stated" },
];

const at = (iso: string) => new Date(iso);

describe("stepOutcomeOf", () => {
  it("takes the outcome the message records, whatever its wording", () => {
    expect(stepOutcomeOf("Something reworded entirely.", "completed")).toBe("completed");
    expect(stepOutcomeOf("Completed automated step: Supplier check.", "failed")).toBe("failed");
  });

  it("falls back to the tool and automated outcome lines on messages written before the outcome was recorded", () => {
    expect(stepOutcomeOf("Completed automated step: Supplier check.")).toBe("completed");
    expect(stepOutcomeOf("Completed tool step: Registry lookup. Partial results.")).toBe("completed");
    expect(stepOutcomeOf("This automated step (Supplier check) could not be started: timeout.")).toBe("failed");
    expect(stepOutcomeOf("This tool step (Registry lookup) could not run: the source is unavailable.")).toBe("failed");
    expect(stepOutcomeOf("Running automated step: Supplier check. This step completes on its own")).toBeNull();
    expect(stepOutcomeOf("Waiting on the source for step: Registry lookup.")).toBeNull();
  });

  it("only automated and MCP steps carry a result card", () => {
    expect(isResultStepType("auto")).toBe(true);
    expect(isResultStepType("mcp")).toBe(true);
    expect(isResultStepType("ai_task")).toBe(false);
    expect(isResultStepType(null)).toBe(false);
  });
});

describe("buildStepResult", () => {
  it("pairs what was sent (labelled from the step's request fields) with the output recorded for this message", () => {
    const view = buildStepResult({
      content: "Completed automated step: Supplier check.",
      messageCreatedAt: at("2026-11-13T12:00:10Z"),
      stepRequest: { respondent_reg: "67 890 123 456", extra: { page: 2 } },
      requestFields,
      outputs: [
        { fields: [field("reg_valid", "No (earlier run)")], createdAt: at("2026-11-13T11:00:00Z") },
        { fields: [field("reg_valid", "No", { citations: [] }), field("parts", "", { type: "group", items: [] })], createdAt: at("2026-11-13T12:00:09Z") },
        { fields: [field("reg_valid", "Yes (later run)")], createdAt: at("2026-11-13T13:00:00Z") },
      ],
    });

    expect(view).toEqual({
      outcome: "completed",
      request: [
        { key: "respondent_reg", label: "Registration number as stated", value: "67 890 123 456" },
        { key: "extra", label: "extra", value: '{\n  "page": 2\n}' },
      ],
      response: [{ key: "reg_valid", label: "REG_VALID", value: "No" }],
    });
  });

  it("keeps a field's citations", () => {
    const citation = { serverId: "s", serverLabel: "Registry", toolName: "search", locator: "Record 1", title: null, url: null, recordedAt: null };
    const view = buildStepResult({
      content: "Completed tool step: Registry lookup.",
      messageCreatedAt: at("2026-11-13T12:00:10Z"),
      stepRequest: undefined,
      requestFields: [],
      outputs: [{ fields: [field("name", "ACME", { citations: [citation] })], createdAt: at("2026-11-13T12:00:09Z") }],
    });

    expect(view?.request).toEqual([]);
    expect(view?.response).toEqual([{ key: "name", label: "NAME", value: "ACME", citations: [citation] }]);
  });

  it("shows a failed step's request but never borrows an earlier run's output", () => {
    const view = buildStepResult({
      content: "This automated step (Supplier check) could not be started: timeout.",
      messageCreatedAt: at("2026-11-13T12:00:10Z"),
      stepRequest: { respondent_reg: "67 890 123 456" },
      requestFields,
      outputs: [{ fields: [field("reg_valid", "No")], createdAt: at("2026-11-13T11:00:00Z") }],
    });

    expect(view?.outcome).toBe("failed");
    expect(view?.request).toHaveLength(1);
    expect(view?.response).toEqual([]);
  });

  it("is null for a message that is not an outcome line", () => {
    expect(
      buildStepResult({ content: "Waiting on the source for step: X.", messageCreatedAt: new Date(), stepRequest: undefined, requestFields: [], outputs: [] }),
    ).toBeNull();
  });

  it("builds the card from the outcome the message records", () => {
    const view = buildStepResult({
      content: "Completed automated step: Supplier check.",
      stepOutcome: "failed",
      messageCreatedAt: new Date(),
      stepRequest: undefined,
      requestFields: [],
      outputs: [],
    });

    expect(view?.outcome).toBe("failed");
  });
});
