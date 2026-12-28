import { describe, expect, it } from "vitest";
import { findContractProblem, nextContract, parseContract, renderContract } from "./contract-version.js";

const committed = { contract: 4, fingerprint: "old" };

describe("the contract version", () => {
  it("round-trips through the generated file", () => {
    expect(parseContract(renderContract(committed))).toEqual(committed);
    expect(parseContract("nothing here")).toBeNull();
  });

  it("rises by one when the interface changed, and only once per change", () => {
    expect(nextContract("old", committed, committed)).toEqual(committed);
    expect(nextContract("new", committed, committed)).toEqual({ contract: 5, fingerprint: "new" });
    expect(nextContract("newer", { contract: 5, fingerprint: "new" }, committed)).toEqual({
      contract: 5,
      fingerprint: "newer",
    });
  });

  it("keeps a number raised by hand, for a change of meaning the types cannot show", () => {
    const raised = { contract: 5, fingerprint: "old" };

    expect(nextContract("old", raised, committed)).toEqual(raised);
    expect(findContractProblem("old", raised, committed)).toBeNull();
  });

  it("starts at one", () => {
    expect(nextContract("first", { contract: 0, fingerprint: "" }, null)).toEqual({ contract: 1, fingerprint: "first" });
  });

  it("fails when the committed file is stale", () => {
    expect(findContractProblem("new", committed, null)).toMatch(/pnpm contract:update/);
  });

  it("fails when the fingerprint differs from the base branch without a higher number", () => {
    const current = { contract: 4, fingerprint: "new" };

    expect(findContractProblem("new", current, committed)).toMatch(/pnpm contract:update/);
    expect(findContractProblem("new", { ...current, contract: 5 }, committed)).toBeNull();
    expect(findContractProblem("new", current, null)).toBeNull();
  });
});
