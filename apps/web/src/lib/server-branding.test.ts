import { beforeEach, describe, expect, it, vi } from "vitest";
import { LinkProblemError } from "./link-problem-error";

const mocks = vi.hoisted(() => ({ branding: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("./server-backend", () => ({
  serverBackend: async () => ({ client: { settings: { getBranding: { query: mocks.branding } } } }),
}));

const { loadServerBranding } = await import("./server-branding");

describe("loadServerBranding", () => {
  beforeEach(() => {
    mocks.branding.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("returns the install's own brand", async () => {
    const branding = { displayName: "Acme", customDisplayName: "Acme", primaryColour: "#0f766e", logoVersion: 2 };
    mocks.branding.mockResolvedValue(branding);

    await expect(loadServerBranding()).resolves.toEqual({ branding, problem: null });
  });

  it("falls back to the default brand and says why, when the backend cannot be used", async () => {
    mocks.branding.mockRejectedValue(new LinkProblemError({ kind: "backend-unavailable" }));

    const loaded = await loadServerBranding();

    expect(loaded.problem).toEqual({ kind: "backend-unavailable" });
    expect(loaded.branding.displayName).toBe("Wayfinder");
  });

  it("does not take the whole page down for a brand it could not read", async () => {
    mocks.branding.mockRejectedValue(new Error("boom"));

    await expect(loadServerBranding()).resolves.toMatchObject({ problem: null, branding: { logoVersion: null } });
  });
});
