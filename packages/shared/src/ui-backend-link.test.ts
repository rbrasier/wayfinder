import { describe, expect, it } from "vitest";
import { linkProblemResponse, readContract, readLinkProblem } from "./ui-backend-link";

describe("the link between the UI and the backend", () => {
  it("carries a problem through a response, whatever the body becomes", () => {
    const response = linkProblemResponse({ kind: "contract-mismatch", uiContract: 3, backendContract: 4 });

    expect(response.status).toBe(409);
    expect(readLinkProblem(response.headers)).toEqual({
      kind: "contract-mismatch",
      uiContract: 3,
      backendContract: 4,
    });
  });

  it("tells a refused signature apart from a visitor who is signed out", () => {
    const response = linkProblemResponse({ kind: "caller-refused" });

    expect(response.status).toBe(401);
    expect(readLinkProblem(response.headers)).toEqual({ kind: "caller-refused" });
    expect(readLinkProblem(new Response(null, { status: 401 }).headers)).toBeNull();
  });

  it("tells an unreachable backend apart from one that went silent", () => {
    expect(linkProblemResponse({ kind: "backend-unavailable" }).status).toBe(502);
    expect(linkProblemResponse({ kind: "backend-timeout" }).status).toBe(504);
  });

  it("reads no problem from an ordinary or malformed response", () => {
    expect(readLinkProblem(new Headers())).toBeNull();
    expect(readLinkProblem(new Headers({ "x-wayfinder-link-problem": "{oops" }))).toBeNull();
    expect(readLinkProblem(new Headers({ "x-wayfinder-link-problem": '{"kind":"other"}' }))).toBeNull();
  });

  it("reads a contract number only when it is one", () => {
    expect(readContract("12")).toBe(12);
    expect(readContract(null)).toBeNull();
    expect(readContract("1.5")).toBeNull();
    expect(readContract("abc")).toBeNull();
  });
});
