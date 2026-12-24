import { createDefaultAuthConfig, ok, err, domainError, type Result } from "@wayfinder/domain";
import { describe, expect, it, vi } from "vitest";
import { createDatabase } from "../../db/client";
import { createAuth, type Auth } from "../better-auth";
import { createSessionRevocationRegistry } from "../session-revocation";

// postgres-js does not connect until a query runs, and nothing listens on this
// port, so a request that gets past the gate fails at the database rather than
// passing by accident.
const database = createDatabase("postgres://user:pass@127.0.0.1:1/wayfinder_test");

const authWith = (isRegistrationEnabled?: () => Promise<Result<boolean>>): Auth =>
  createAuth(database, {
    secret: "test-secret-value-at-least-32-chars-long",
    baseURL: "http://localhost:3000",
    adminSeedEmail: undefined,
    authMethod: { type: "email-password" },
    authConfig: createDefaultAuthConfig(),
    sessionRevocations: createSessionRevocationRegistry(),
    ...(isRegistrationEnabled ? { isRegistrationEnabled } : {}),
  });

const post = (auth: Auth, path: string, body: Record<string, string>): Promise<Response> =>
  auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify(body),
    }),
  );

const account = { email: "new@example.com", password: "a-long-password", name: "New User" };

describe("public registration gate", () => {
  it("refuses a sign-up request when registration is turned off", async () => {
    const response = await post(authWith(async () => ok(false)), "/sign-up/email", account);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "REGISTRATION_DISABLED" });
  });

  it("lets a sign-up request through to the database when registration is on", async () => {
    const isRegistrationEnabled = vi.fn(async () => ok(true));

    const response = await post(authWith(isRegistrationEnabled), "/sign-up/email", account);

    expect(isRegistrationEnabled).toHaveBeenCalledOnce();
    expect(response.status).toBe(500);
  });

  it("refuses the sign-up when the setting cannot be read", async () => {
    const auth = authWith(async () => err(domainError("INFRA_FAILURE", "settings unavailable")));

    const response = await post(auth, "/sign-up/email", account);

    expect(response.status).toBe(503);
  });

  it("does not consult the setting for a sign-in", async () => {
    const isRegistrationEnabled = vi.fn(async () => ok(false));

    const response = await post(authWith(isRegistrationEnabled), "/sign-in/email", account);

    expect(isRegistrationEnabled).not.toHaveBeenCalled();
    expect(response.status).not.toBe(403);
  });

  // First-run setup creates the administrator through the server API, with no
  // request behind it. A stored "off" must not lock the installer out.
  it("does not gate the server's own account creation", async () => {
    const isRegistrationEnabled = vi.fn(async () => ok(false));
    const api = authWith(isRegistrationEnabled).api as unknown as {
      signUpEmail: (input: { body: typeof account }) => Promise<unknown>;
    };

    await expect(api.signUpEmail({ body: account })).rejects.toThrow();
    expect(isRegistrationEnabled).not.toHaveBeenCalled();
  });
});
