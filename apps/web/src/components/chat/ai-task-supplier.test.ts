import { describe, expect, it } from "vitest";
import { supplierLine } from "./ai-task-supplier";

describe("supplierLine", () => {
  it("names the agent and its marker", () => {
    expect(supplierLine({ kind: "agent", name: "Fraud check", classification: "external" })).toBe(
      "From Fraud check (external agent)",
    );
  });

  it("names the person who entered it, if they still have an account", () => {
    expect(supplierLine({ kind: "person", name: "Sam Lee" })).toBe("Entered by Sam Lee");
    expect(supplierLine({ kind: "person", name: null })).toBe("Entered by a person");
  });

  it("says why there is no result", () => {
    expect(supplierLine({ kind: "person", name: "Sam Lee", noResultReason: "Low value." })).toBe(
      "Sam Lee continued without a result: Low value.",
    );
    expect(supplierLine({ kind: "person", name: null, noResultReason: "Low value." })).toBe(
      "A person continued without a result: Low value.",
    );
  });

  it("says nothing for Wayfinder's own result", () => {
    expect(supplierLine(null)).toBeNull();
  });
});
