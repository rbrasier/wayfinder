import { TRPCClientError } from "@trpc/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LinkProblemError } from "./link-problem-error";

const mocks = vi.hoisted(() => ({ cookie: null as string | null, viewer: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(mocks.cookie ? { cookie: mocks.cookie } : {}) }));
vi.mock("./server-backend", () => ({ serverBackend: async () => ({ client: { user: { viewer: { query: mocks.viewer } } } }) }));

const { resolveServerViewer } = await import("./server-viewer");

describe("resolveServerViewer", () => {
  beforeEach(() => {
    mocks.cookie = "better-auth.session_token=a.b";
    mocks.viewer.mockReset();
  });

  it("does not ask the backend about a visitor with no session", async () => {
    mocks.cookie = "theme=dark";

    await expect(resolveServerViewer()).resolves.toEqual({ hasSessionCookie: false, viewer: null });
    expect(mocks.viewer).not.toHaveBeenCalled();
  });

  it("tells an expired session apart from none", async () => {
    mocks.viewer.mockResolvedValue(null);

    await expect(resolveServerViewer()).resolves.toEqual({ hasSessionCookie: true, viewer: null });
  });

  it("says who the page is for, and whether an admin is viewing as them", async () => {
    mocks.viewer.mockResolvedValue({ isAdmin: false, isSimulated: true, permissions: ["admin:users"] });

    const { viewer } = await resolveServerViewer();

    expect(viewer).toEqual({ isAdmin: false, isSimulated: true, permissions: new Set(["admin:users"]) });
  });

  it("never mistakes a backend it cannot reach for a signed-out visitor", async () => {
    mocks.viewer.mockRejectedValue(TRPCClientError.from(new LinkProblemError({ kind: "backend-unavailable" })));

    await expect(resolveServerViewer()).rejects.toBeInstanceOf(LinkProblemError);
  });

  it("passes on any other failure", async () => {
    mocks.viewer.mockRejectedValue(new TRPCClientError("INTERNAL_SERVER_ERROR"));

    await expect(resolveServerViewer()).rejects.toThrow("INTERNAL_SERVER_ERROR");
  });
});
