import { describe, expect, it, vi } from "vitest";
import { MAX_AGENT_RESPONSE_BYTES, buildGuardedAgentFetch } from "./guarded-agent-fetch";

const build = (options: { addresses?: string[]; response?: Response } = {}) => {
  const fetchUrl = vi.fn(async (_url: string, _init?: RequestInit) => options.response ?? new Response("{}", { status: 200 }));
  const guarded = buildGuardedAgentFetch({
    registeredUrl: "https://risk.example/card.json",
    headers: { Authorization: "Bearer secret" },
    signal: AbortSignal.timeout(5_000),
    resolveHost: async () => options.addresses ?? ["10.1.2.3"],
    fetchUrl,
  });
  return { guarded, fetchUrl };
};

describe("buildGuardedAgentFetch", () => {
  it("adds the sign-in to a request to the registered origin, private address or not", async () => {
    const { guarded, fetchUrl } = build();

    await guarded("https://risk.example/rpc", { method: "POST", headers: { "Content-Type": "application/json" } });

    const init = fetchUrl.mock.calls[0]![1]!;
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer secret");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(init.redirect).toBe("manual");
  });

  it("refuses another origin before sending anything to it", async () => {
    const { guarded, fetchUrl } = build();

    await expect(guarded("https://elsewhere.example/rpc")).rejects.toThrow("different address");
    await expect(guarded("http://risk.example/rpc")).rejects.toThrow("different address");
    expect(fetchUrl).not.toHaveBeenCalled();
  });

  it("refuses a host that resolves to a cloud metadata address", async () => {
    const { guarded, fetchUrl } = build({ addresses: ["10.1.2.3", "169.254.169.254"] });

    await expect(guarded("https://risk.example/rpc")).rejects.toThrow("metadata");
    expect(fetchUrl).not.toHaveBeenCalled();
  });

  it("refuses a redirect instead of following it", async () => {
    const { guarded, fetchUrl } = build({
      response: new Response(null, { status: 307, headers: { location: "https://elsewhere.example" } }),
    });

    await expect(guarded("https://risk.example/rpc")).rejects.toThrow("redirect");
    expect(fetchUrl).toHaveBeenCalledOnce();
  });

  it("refuses a body over the size cap", async () => {
    const { guarded } = build({ response: new Response("x".repeat(MAX_AGENT_RESPONSE_BYTES + 1)) });

    await expect(guarded("https://risk.example/rpc")).rejects.toThrow("larger than");
  });
});
