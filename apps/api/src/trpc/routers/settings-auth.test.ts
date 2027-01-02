import {
  createDefaultAuthConfig,
  type AuthConfig,
  type OidcSettings,
  type PermissionKey,
} from "@wayfinder/domain";
import { describe, expect, it } from "vitest";
import type { Container } from "#api/lib/container";
import { createCallerFactory, router, type TrpcContext } from "../trpc";
import { authSettingsProcedures } from "./settings-auth";

const testRouter = router({ settings: router(authSettingsProcedures) });
const createCaller = createCallerFactory(testRouter);

const issuer = "https://login.example.com";
const completeOidc: OidcSettings = {
  issuer,
  clientId: "client",
  clientSecret: "stored-secret",
  scopes: "groups",
  displayName: "Okta",
};

interface AuditEntry {
  action: string;
  metadata: Record<string, unknown>;
}

const containerFor = (
  storedConfig: AuthConfig,
  oidcAllowedIssuers: readonly string[] | null = null,
) => {
  const writes: AuthConfig[] = [];
  const audits: AuditEntry[] = [];
  const container = {
    oidcAllowedIssuers,
    env: { BETTER_AUTH_URL: "https://wayfinder.example.com" },
    runtimeConfig: {
      getAuthConfig: async () => storedConfig,
      isPkiEnvConfigured: () => false,
      invalidateAuth: () => undefined,
    },
    services: {
      emailSender: { isConfigured: async () => false },
      errorLogger: { log: async () => undefined },
      auditLogger: {
        log: async (entry: AuditEntry) => {
          audits.push(entry);
        },
      },
    },
    repos: {
      systemSettings: {
        set: async (_key: string, value: string) => {
          writes.push(JSON.parse(value) as AuthConfig);
          return { data: undefined };
        },
      },
    },
  } as unknown as Container;
  return { container, writes, audits };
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

const oidcOn = (oidc: OidcSettings = completeOidc): AuthConfig => ({
  ...createDefaultAuthConfig(),
  oidcEnabled: true,
  oidc,
});

const saveInput = {
  emailPasswordEnabled: true,
  entraEnabled: false,
  entra: { tenantId: "", clientId: "" },
};

const oidcInput = {
  issuer,
  clientId: "client",
  clientSecret: null,
  scopes: "groups",
  displayName: "Okta",
};

describe("settings router — enabledAuthMethods", () => {
  it("offers OIDC sign-in under its display name when it is enabled and complete", async () => {
    const { container } = containerFor(oidcOn());

    const methods = await createCaller(contextFor(container)).settings.enabledAuthMethods();

    expect(methods.oidc).toBe(true);
    expect(methods.oidcLabel).toBe("Okta");
  });

  it("does not offer OIDC sign-in when it is switched off", async () => {
    const { container } = containerFor({ ...oidcOn(), oidcEnabled: false });

    const methods = await createCaller(contextFor(container)).settings.enabledAuthMethods();

    expect(methods.oidc).toBe(false);
  });

  // Tightening OIDC_ALLOWED_ISSUERS must take effect without an admin re-saving.
  it("does not offer OIDC sign-in when the stored issuer is outside the allowlist", async () => {
    const { container } = containerFor(oidcOn(), ["https://other.example.com"]);

    const methods = await createCaller(contextFor(container)).settings.enabledAuthMethods();

    expect(methods.oidc).toBe(false);
  });
});

describe("settings router — getAuthConfig", () => {
  it("returns the OIDC settings with the secret redacted, plus the redirect URI and allowlist", async () => {
    const { container } = containerFor(oidcOn(), [issuer]);

    const config = await createCaller(contextFor(container)).settings.getAuthConfig();

    expect(config.oidcEnabled).toBe(true);
    expect(config.oidc).toEqual({ ...completeOidc, clientSecret: "set" });
    expect(config.oidcRedirectUri).toBe("https://wayfinder.example.com/api/auth/callback/oidc");
    expect(config.oidcAllowedIssuers).toEqual([issuer]);
  });
});

describe("settings router — setAuthConfig OIDC", () => {
  it("stores the OIDC settings, dropping a trailing slash from the issuer", async () => {
    const { container, writes } = containerFor(createDefaultAuthConfig());

    await createCaller(contextFor(container)).settings.setAuthConfig({
      ...saveInput,
      oidcEnabled: true,
      oidc: { ...oidcInput, issuer: `${issuer}/`, clientSecret: "new-secret" },
    });

    expect(writes[0]?.oidcEnabled).toBe(true);
    expect(writes[0]?.oidc).toEqual({ ...completeOidc, clientSecret: "new-secret" });
  });

  it("keeps the stored secret when the field is left blank", async () => {
    const { container, writes } = containerFor(oidcOn());

    await createCaller(contextFor(container)).settings.setAuthConfig({
      ...saveInput,
      oidcEnabled: true,
      oidc: oidcInput,
    });

    expect(writes[0]?.oidc.clientSecret).toBe("stored-secret");
  });

  // An older client that does not know about OIDC must not switch it off.
  it("keeps the stored OIDC settings when the request omits them", async () => {
    const { container, writes } = containerFor(oidcOn());

    await createCaller(contextFor(container)).settings.setAuthConfig(saveInput);

    expect(writes[0]?.oidcEnabled).toBe(true);
    expect(writes[0]?.oidc).toEqual(completeOidc);
  });

  it("falls back to the default button label when it is left blank", async () => {
    const { container, writes } = containerFor(oidcOn());

    await createCaller(contextFor(container)).settings.setAuthConfig({
      ...saveInput,
      oidcEnabled: true,
      oidc: { ...oidcInput, displayName: "  " },
    });

    expect(writes[0]?.oidc.displayName).toBe("SSO");
  });

  it("refuses a plain-http issuer on a network host", async () => {
    const { container, writes } = containerFor(oidcOn());

    await expect(
      createCaller(contextFor(container)).settings.setAuthConfig({
        ...saveInput,
        oidcEnabled: true,
        oidc: { ...oidcInput, issuer: "http://login.example.com" },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/https/) });
    expect(writes).toHaveLength(0);
  });

  // The allowlist is what stops an admin pointing sign-in at a provider they run.
  it("refuses an issuer outside OIDC_ALLOWED_ISSUERS, even with OIDC switched off", async () => {
    const { container, writes } = containerFor(createDefaultAuthConfig(), [issuer]);

    await expect(
      createCaller(contextFor(container)).settings.setAuthConfig({
        ...saveInput,
        oidcEnabled: false,
        oidc: { ...oidcInput, issuer: "https://evil.example.com", clientSecret: "secret" },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/allowed issuers/) });
    expect(writes).toHaveLength(0);
  });

  it("records the change in the audit log without any secret", async () => {
    const { container, audits } = containerFor(createDefaultAuthConfig());

    await createCaller(contextFor(container)).settings.setAuthConfig({
      ...saveInput,
      oidcEnabled: true,
      oidc: { ...oidcInput, clientSecret: "new-secret" },
    });

    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe("settings.auth.updated");
    expect(audits[0]?.metadata).toMatchObject({ oidcEnabled: true, oidcIssuer: issuer, oidcSecretChanged: true });
    expect(JSON.stringify(audits[0]?.metadata)).not.toContain("new-secret");
  });
});

describe("settings router — setAuthConfig lockout guard", () => {
  const methodsOff = { ...saveInput, emailPasswordEnabled: false };

  it("lets an admin turn every other method off when OIDC sign-in is usable", async () => {
    const { container, writes } = containerFor(createDefaultAuthConfig());

    await expect(
      createCaller(contextFor(container)).settings.setAuthConfig({
        ...methodsOff,
        oidcEnabled: true,
        oidc: { ...oidcInput, clientSecret: "secret" },
      }),
    ).resolves.toEqual({ ok: true });
    expect(writes).toHaveLength(1);
  });

  it("refuses to turn every method off when OIDC is enabled but missing its secret", async () => {
    const { container, writes } = containerFor(createDefaultAuthConfig());

    await expect(
      createCaller(contextFor(container)).settings.setAuthConfig({
        ...methodsOff,
        oidcEnabled: true,
        oidc: oidcInput,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(writes).toHaveLength(0);
  });
});
