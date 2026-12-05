import { describe, it, expect } from "vitest";
import type { AuthConfig } from "@wayfinder/domain";
import { createDatabase } from "../../db/client";
import { createAuth, microsoftProviderFor, type AuthMethod } from "../better-auth";

describe("AuthMethod discriminated union", () => {
  it("accepts email-password as the default mechanism", () => {
    const method: AuthMethod = { type: "email-password" };
    expect(method.type).toBe("email-password");
  });

  it("accepts google-oauth and other", () => {
    const a: AuthMethod = { type: "google-oauth" };
    const b: AuthMethod = { type: "other" };
    expect(a.type).toBe("google-oauth");
    expect(b.type).toBe("other");
  });
});

describe("microsoftProviderFor", () => {
  const fullEntra = { tenantId: "tenant", clientId: "client", clientSecret: "secret" };

  it("returns null when Entra is disabled even if credentials are present", () => {
    const config: AuthConfig = {
      emailPasswordEnabled: true,
      entraEnabled: false,
      entra: fullEntra,
    };

    expect(microsoftProviderFor(config)).toBeNull();
  });

  it("returns the Microsoft provider options when Entra is enabled and configured", () => {
    const config: AuthConfig = {
      emailPasswordEnabled: false,
      entraEnabled: true,
      entra: fullEntra,
    };

    expect(microsoftProviderFor(config)).toEqual({
      clientId: "client",
      clientSecret: "secret",
      tenantId: "tenant",
    });
  });

  it("returns the provider when both methods are enabled", () => {
    const config: AuthConfig = {
      emailPasswordEnabled: true,
      entraEnabled: true,
      entra: fullEntra,
    };

    expect(microsoftProviderFor(config)).not.toBeNull();
  });

  it("returns null when Entra is enabled but credentials are blank (fail closed)", () => {
    const config: AuthConfig = {
      emailPasswordEnabled: true,
      entraEnabled: true,
      entra: { tenantId: "tenant", clientId: "", clientSecret: "" },
    };

    expect(microsoftProviderFor(config)).toBeNull();
  });
});

describe("createAuth id generation", () => {
  // Better Auth defaults to random string ids, but every core_* table declares
  // `id` as a Postgres uuid column. Without this option Postgres rejects the
  // insert: "invalid input syntax for type uuid". Constructing the client with
  // a dummy URL is safe — postgres-js does not connect until a query runs.
  const database = createDatabase("postgres://user:pass@localhost:5432/wayfinder_test");

  const config = {
    secret: "test-secret-value-at-least-32-chars-long",
    baseURL: "http://localhost:3000",
    adminSeedEmail: undefined,
    authMethod: { type: "email-password" } as AuthMethod,
    authConfig: {
      emailPasswordEnabled: true,
      entraEnabled: false,
      entra: { tenantId: "", clientId: "", clientSecret: "" },
    } satisfies AuthConfig,
  };

  it("configures Better Auth to generate uuid ids for the database", () => {
    const auth = createAuth(database, config);

    const options = (
      auth as unknown as {
        options?: { advanced?: { database?: { generateId?: unknown } } };
      }
    ).options;

    expect(options?.advanced?.database?.generateId).toBe("uuid");
  });
});

describe("createAuth account linking", () => {
  const database = createDatabase("postgres://user:pass@localhost:5432/wayfinder_test");

  const config = {
    secret: "test-secret-value-at-least-32-chars-long",
    baseURL: "http://localhost:3000",
    adminSeedEmail: undefined,
    authMethod: { type: "email-password" } as AuthMethod,
    authConfig: {
      emailPasswordEnabled: true,
      entraEnabled: true,
      entra: { tenantId: "tenant", clientId: "client", clientSecret: "secret" },
    } satisfies AuthConfig,
  };

  const linkingOptions = () => {
    const auth = createAuth(database, config);
    return (
      auth as unknown as {
        options?: {
          account?: {
            accountLinking?: {
              enabled?: boolean;
              trustedProviders?: string[];
              requireLocalEmailVerified?: boolean;
            };
          };
          databaseHooks?: { account?: { create?: { before?: unknown; after?: unknown } } };
        };
      }
    ).options;
  };

  // Better Auth refuses to link an OAuth identity into a local user whose
  // `emailVerified` is false, and Wayfinder never verifies email addresses —
  // so without this every password account was unreachable via Entra.
  it("does not require a locally verified email before linking", () => {
    expect(linkingOptions()?.account?.accountLinking?.requireLocalEmailVerified).toBe(false);
  });

  it("keeps implicit linking enabled with Microsoft trusted", () => {
    const accountLinking = linkingOptions()?.account?.accountLinking;

    expect(accountLinking?.enabled).toBe(true);
    expect(accountLinking?.trustedProviders).toContain("microsoft");
  });

  // Disabling the local-verification gate is only safe because this hook strips
  // the password the moment an Entra identity attaches to the account.
  it("registers the account-create hook that enforces Entra precedence", () => {
    expect(typeof linkingOptions()?.databaseHooks?.account?.create?.before).toBe("function");
  });

  // It has to be `before`, not `after`. Better Auth wraps the whole request in
  // `runWithAdapter`, which defers every `create.after` hook to the end of that
  // request — i.e. after the post-link session has been issued — so revoking
  // sessions from an `after` hook destroys the sign-in that triggered the link
  // and the user lands back on /login.
  it("does not enforce precedence from an after hook", () => {
    expect(linkingOptions()?.databaseHooks?.account?.create?.after).toBeUndefined();
  });
});

describe("createAuth OIDC sign-in", () => {
  const database = createDatabase("postgres://user:pass@localhost:5432/wayfinder_test");

  const baseConfig = {
    secret: "test-secret-value-at-least-32-chars-long",
    baseURL: "http://localhost:3000",
    adminSeedEmail: undefined,
    authMethod: { type: "email-password" } as AuthMethod,
    authConfig: {
      emailPasswordEnabled: true,
      entraEnabled: false,
      entra: { tenantId: "", clientId: "", clientSecret: "" },
    } satisfies AuthConfig,
  };

  const oidc = {
    issuer: "https://login.example.com",
    clientId: "client",
    clientSecret: "secret",
    scopes: ["openid", "email", "profile"],
  };

  interface InspectableOptions {
    account?: { accountLinking?: { trustedProviders?: string[] } };
    plugins?: { id: string; options?: { config?: { providerId: string; disableSignUp?: boolean }[] } }[];
  }

  const optionsOf = (auth: unknown): InspectableOptions | undefined =>
    (auth as { options?: InspectableOptions }).options;

  it("registers the OIDC provider, with sign-up off, when it is configured", () => {
    const options = optionsOf(createAuth(database, { ...baseConfig, oidc }));
    const genericOAuth = options?.plugins?.find((plugin) => plugin.id === "generic-oauth");

    expect(genericOAuth?.options?.config?.map((provider) => provider.providerId)).toEqual(["oidc"]);
    expect(genericOAuth?.options?.config?.[0]?.disableSignUp).toBe(true);
  });

  // Not trusted: Better Auth then links an OIDC sign-in to the admin-made
  // account only when the provider asserts email_verified. A trusted provider
  // links on any address its users can type, which is an account takeover.
  it("does not trust the OIDC provider to link unverified addresses", () => {
    const options = optionsOf(createAuth(database, { ...baseConfig, oidc }));

    expect(options?.account?.accountLinking?.trustedProviders).toEqual(["microsoft"]);
  });

  it("offers no OIDC sign-in and trusts no OIDC identity when it is not configured", () => {
    const options = optionsOf(createAuth(database, { ...baseConfig, oidc: null }));

    expect(options?.plugins?.some((plugin) => plugin.id === "generic-oauth") ?? false).toBe(false);
    expect(options?.account?.accountLinking?.trustedProviders).not.toContain("oidc");
  });
});
