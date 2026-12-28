import { describe, expect, it } from "vitest";
import { readBackendConnection } from "./backend-connection";

const split = { BACKEND_URL: "https://backend.internal:3001", UI_BACKEND_SECRET: "x".repeat(32) };

describe("readBackendConnection", () => {
  it("keeps internal addresses to itself when the backend is elsewhere", () => {
    expect(readBackendConnection(split).forwardsInternalRoutes).toBe(false);
  });

  it("forwards internal addresses in a combined deployment, whose scheduler calls the UI", () => {
    expect(readBackendConnection({ ...split, WAYFINDER_COMBINED: "true" }).forwardsInternalRoutes).toBe(true);
  });

  it("names what is missing", () => {
    expect(() => readBackendConnection({ ...split, BACKEND_URL: "" })).toThrow("BACKEND_URL");
    expect(() => readBackendConnection({ ...split, UI_BACKEND_SECRET: undefined })).toThrow("UI_BACKEND_SECRET");
  });
});
