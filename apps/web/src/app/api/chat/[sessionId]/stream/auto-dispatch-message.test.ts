import { describe, expect, it } from "vitest";
import { domainError } from "@wayfinder/domain";
import { autoDispatchMessage } from "./auto-dispatch-message";

describe("autoDispatchMessage", () => {
  it("says why a step could not be started", () => {
    expect(autoDispatchMessage({ error: domainError("VALIDATION_FAILED", "Required inputs are blank: Category.") }, "Vendor lookup")).toBe(
      "This automated step (Vendor lookup) could not be started: Required inputs are blank: Category.",
    );
  });

  it("says a dispatched step is running on its own", () => {
    expect(autoDispatchMessage({ data: { status: "pending" } }, "Vendor lookup")).toBe(
      "Running automated step: Vendor lookup. This step completes on its own — no input is needed.",
    );
  });

  it("leaves a step that finished at once to the outcome message its applied result records", () => {
    expect(autoDispatchMessage({ data: { status: "completed" } }, "Vendor lookup")).toBeNull();
    expect(autoDispatchMessage({ data: { status: "failed" } }, "Vendor lookup")).toBeNull();
  });
});
