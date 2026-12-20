import { DEFAULT_SESSION_POLICY, type AuthConfig, type PermissionKey } from "@wayfinder/domain";
import { describe, expect, it } from "vitest";
import type { Container } from "@/lib/container";
import { createCallerFactory, router, type TrpcContext } from "../trpc";
import { authSettingsProcedures } from "./settings-auth";

const testRouter = router({ settings: router(authSettingsProcedures) });
const createCaller = createCallerFactory(testRouter);

const storedConfig: AuthConfig = {
  emailPasswordEnabled: true,
  entraEnabled: false,
  entra: { tenantId: "", clientId: "", clientSecret: "" },
  pkiEnabled: false,
  pki: { sessionTtlHours: 8 },
  sessionPolicy: DEFAULT_SESSION_POLICY,
};

const containerFor = (oidcSignIn: { enabled: boolean; displayName: string }) => {
  const writes: string[] = [];
  const container = {
    oidcSignIn,
    runtimeConfig: {
      getAuthConfig: async () => storedConfig,
      isPkiEnvConfigured: () => false,
      invalidateAuth: () => undefined,
    },
    services: {
      emailSender: { isConfigured: async () => false },
      errorLogger: { log: async () => undefined },
    },
    repos: {
      systemSettings: {
        set: async (_key: string, value: string) => {
          writes.push(value);
          return { data: undefined };
        },
      },
    },
  } as unknown as Container;
  return { container, writes };
};

const contextFor = (container: Container): TrpcContext => ({
  container,
  userId: "admin",
  authSessionId: null,
  isAdmin: true,
  impersonatorId: null,
  impersonationCookie: null,
  permissions: new Set<PermissionKey>(),
  headers: new Headers(),
});

const methodsOff = {
  emailPasswordEnabled: false,
  entraEnabled: false,
  entra: { tenantId: "", clientId: "" },
};

describe("settings router — enabledAuthMethods", () => {
  it("offers OIDC sign-in under its display name when the environment configures it", async () => {
    const { container } = containerFor({ enabled: true, displayName: "Okta" });

    const methods = await createCaller(contextFor(container)).settings.enabledAuthMethods();

    expect(methods.oidc).toBe(true);
    expect(methods.oidcLabel).toBe("Okta");
  });

  it("does not offer OIDC sign-in when the environment leaves it off", async () => {
    const { container } = containerFor({ enabled: false, displayName: "SSO" });

    const methods = await createCaller(contextFor(container)).settings.enabledAuthMethods();

    expect(methods.oidc).toBe(false);
  });
});

describe("settings router — setAuthConfig lockout guard", () => {
  // OIDC has no AuthConfig flag, so the guard must learn about it from the
  // environment or an OIDC-only deployment could never turn passwords off.
  it("lets an admin turn every stored method off when OIDC sign-in is configured", async () => {
    const { container, writes } = containerFor({ enabled: true, displayName: "SSO" });

    await expect(createCaller(contextFor(container)).settings.setAuthConfig(methodsOff)).resolves.toEqual({
      ok: true,
    });
    expect(writes).toHaveLength(1);
  });

  it("refuses to turn every method off when OIDC sign-in is not configured", async () => {
    const { container, writes } = containerFor({ enabled: false, displayName: "SSO" });

    await expect(createCaller(contextFor(container)).settings.setAuthConfig(methodsOff)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(writes).toHaveLength(0);
  });
});
