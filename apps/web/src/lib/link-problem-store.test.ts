import { afterEach, describe, expect, it, vi } from "vitest";
import { API_CONTRACT, CONTRACT_HEADER, linkProblemResponse } from "@wayfinder/shared";
import { backendFetch } from "./backend-fetch";
import { currentLinkProblem, recordLinkProblem, subscribeToLinkProblem } from "./link-problem-store";

const answerWith = (response: Response) => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

afterEach(() => {
  vi.unstubAllGlobals();
  recordLinkProblem(null);
});

describe("backendFetch", () => {
  it("states this tab's contract and keeps the caller's own headers", async () => {
    const fetchMock = answerWith(new Response("ok"));

    await backendFetch("/api/x", { method: "POST", headers: { "content-type": "application/json" } });

    const headers = new Headers(fetchMock.mock.calls[0]![1]!.headers);
    expect(headers.get(CONTRACT_HEADER)).toBe(String(API_CONTRACT));
    expect(headers.get("content-type")).toBe("application/json");
  });

  it("records an unreachable backend and clears it once an answer arrives", async () => {
    answerWith(linkProblemResponse({ kind: "backend-unavailable" }));
    await backendFetch("/api/x");
    expect(currentLinkProblem()).toEqual({ kind: "backend-unavailable" });

    answerWith(new Response("ok"));
    await backendFetch("/api/x");
    expect(currentLinkProblem()).toBeNull();
  });

  it("leaves the response body for the caller", async () => {
    answerWith(linkProblemResponse({ kind: "backend-timeout" }));

    expect(await (await backendFetch("/api/x")).json()).toEqual({ error: "Backend timed out." });
  });

  it("tells subscribers only when something changed", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToLinkProblem(listener);

    recordLinkProblem({ kind: "browser-outdated" });
    recordLinkProblem({ kind: "browser-outdated" });
    unsubscribe();
    recordLinkProblem(null);

    expect(listener).toHaveBeenCalledTimes(1);
  });
});
