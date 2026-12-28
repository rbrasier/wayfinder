import { describe, expect, it } from "vitest";
import { linkProblemCopy } from "./link-problem-copy";

describe("linkProblemCopy", () => {
  it("offers a refresh to a tab that is out of date", () => {
    expect(linkProblemCopy({ kind: "browser-outdated" }).action).toBe("Refresh to continue");
  });

  it("offers no refresh when the servers disagree, and says which number each has", () => {
    const copy = linkProblemCopy({ kind: "contract-mismatch", uiContract: 3, backendContract: 4 });

    expect(copy.title).toBe("Versions don't match");
    expect(copy.detail).toContain("UI 3, backend 4");
    expect(copy.action).toBeNull();
  });

  it("tells an operator what to compare when the backend refuses the UI", () => {
    const copy = linkProblemCopy({ kind: "caller-refused" });

    expect(copy.detail).toContain("UI_BACKEND_SECRET");
    expect(copy.action).toBeNull();
  });

  it("names an unreachable and a silent backend the same way", () => {
    expect(linkProblemCopy({ kind: "backend-unavailable" }).title).toBe("Backend unavailable");
    expect(linkProblemCopy({ kind: "backend-timeout" }).title).toBe("Backend unavailable");
  });
});
