import { TRPCClientError } from "@trpc/client";
import { describe, expect, it } from "vitest";
import { LinkProblemError, linkProblemFromDigest, linkProblemOf } from "./link-problem-error";

const problem = { kind: "contract-mismatch", uiContract: 3, backendContract: 4 } as const;

describe("LinkProblemError", () => {
  it("survives the trip to the browser, which only receives an error's digest", () => {
    expect(linkProblemFromDigest(new LinkProblemError(problem).digest)).toEqual(problem);
  });

  it("is found inside the error the tRPC client wraps it in", () => {
    const wrapped = TRPCClientError.from(new LinkProblemError(problem));

    expect(linkProblemOf(wrapped)).toEqual(problem);
  });

  it("is not found in any other error", () => {
    expect(linkProblemOf(new Error("boom"))).toBeNull();
    expect(linkProblemFromDigest("2338472")).toBeNull();
    expect(linkProblemFromDigest(undefined)).toBeNull();
  });
});
