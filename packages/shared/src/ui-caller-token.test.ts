import { jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { API_CONTRACT } from "./api-contract";
import { UI_CALLER_HEADER } from "./ui-backend-link";
import { createUiCallerSigner } from "./ui-caller-token";

const secret = "a-shared-secret-of-at-least-32-characters";

describe("createUiCallerSigner", () => {
  it("signs a one-minute token for exactly this method and path", async () => {
    const sign = createUiCallerSigner(secret);

    const headers = await sign("POST", "/api/trpc/user.me?batch=1");

    const { payload } = await jwtVerify(headers[UI_CALLER_HEADER]!, new TextEncoder().encode(secret));
    expect(payload).toMatchObject({
      iss: "wayfinder-ui",
      aud: "wayfinder-backend",
      method: "POST",
      path: "/api/trpc/user.me?batch=1",
      contract: API_CONTRACT,
    });
    expect(payload.exp! - payload.iat!).toBe(60);
  });

  it("refuses a secret too short to sign with", () => {
    expect(() => createUiCallerSigner("short")).toThrow(/UI_BACKEND_SECRET/);
  });
});
