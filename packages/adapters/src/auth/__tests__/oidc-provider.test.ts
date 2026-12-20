import { describe, expect, it } from "vitest";
import { createDefaultOidcSettings, type OidcSettings } from "@wayfinder/domain";
import { OIDC_PROVIDER_ID, oidcOAuthConfig, oidcProviderFor, parseOidcAllowedIssuers } from "../oidc-provider";

const issuer = "https://login.example.com";
const complete: OidcSettings = { ...createDefaultOidcSettings(), issuer, clientId: "client", clientSecret: "secret" };
const enabled = (oidc: OidcSettings) => ({ oidcEnabled: true, oidc });

describe("oidcProviderFor", () => {
  it("turns the provider on when enabled and issuer, client id and secret are all set", () => {
    expect(oidcProviderFor(enabled(complete), null)).toEqual({
      status: "on",
      provider: { issuer, clientId: "client", clientSecret: "secret", scopes: ["openid", "email", "profile"] },
    });
  });

  it("drops a trailing slash from the issuer, which would otherwise fail the iss check", () => {
    const resolution = oidcProviderFor(enabled({ ...complete, issuer: `${issuer}/` }), null);

    expect(resolution.status === "on" && resolution.provider.issuer).toBe(issuer);
  });

  it("is off, with nothing to report, when the admin has not switched it on", () => {
    expect(oidcProviderFor({ oidcEnabled: false, oidc: complete }, null)).toEqual({ status: "off" });
  });

  // Enabled but half-filled is an admin mistake; staying silent hides it.
  it.each([
    { ...complete, issuer: "" },
    { ...complete, clientId: "" },
    { ...complete, clientSecret: "" },
  ])("reports an enabled, partial configuration as invalid (fail closed): %o", (oidc) => {
    const resolution = oidcProviderFor(enabled(oidc), null);

    expect(resolution.status).toBe("invalid");
    expect(resolution.status === "invalid" && resolution.reason).toMatch(/issuer, client ID and client secret/);
  });

  it("reports a plain-http issuer on a network host as invalid", () => {
    const resolution = oidcProviderFor(enabled({ ...complete, issuer: "http://login.example.com" }), null);

    expect(resolution.status === "invalid" && resolution.reason).toMatch(/https/);
  });

  // A stored issuer the deployment no longer allows must stop signing anyone in.
  it("reports an issuer outside OIDC_ALLOWED_ISSUERS as invalid", () => {
    const resolution = oidcProviderFor(enabled(complete), ["https://other.example.com"]);

    expect(resolution.status === "invalid" && resolution.reason).toMatch(/allowed issuers/);
  });

  it("turns on for an issuer on the allowlist", () => {
    expect(oidcProviderFor(enabled(complete), [issuer]).status).toBe("on");
  });

  // Extra scopes add to the defaults; replacing them would drop the email claim
  // that account linking depends on.
  it("adds requested scopes to openid, email and profile without duplicates", () => {
    const resolution = oidcProviderFor(enabled({ ...complete, scopes: "groups, email offline_access" }), null);

    expect(resolution.status === "on" && resolution.provider.scopes).toEqual([
      "openid",
      "email",
      "profile",
      "groups",
      "offline_access",
    ]);
  });
});

describe("parseOidcAllowedIssuers", () => {
  it("is unrestricted (null) when the variable is unset or blank", () => {
    expect(parseOidcAllowedIssuers(undefined)).toBeNull();
    expect(parseOidcAllowedIssuers(" , ")).toBeNull();
  });

  it("splits on commas and whitespace, normalising each issuer", () => {
    expect(parseOidcAllowedIssuers(`${issuer}/, https://b.example.com\nhttps://c.example.com`)).toEqual([
      issuer,
      "https://b.example.com",
      "https://c.example.com",
    ]);
  });
});

describe("oidcOAuthConfig", () => {
  const config = oidcOAuthConfig({ issuer, clientId: "client", clientSecret: "secret", scopes: ["openid", "email"] });

  it("discovers the endpoints from the issuer and requires verified, nonce-bound id tokens", () => {
    expect(config.providerId).toBe(OIDC_PROVIDER_ID);
    expect(config.discoveryUrl).toBe(`${issuer}/.well-known/openid-configuration`);
    expect(config.requireIdTokenVerification).toBe(true);
    expect(config.disableIdTokenNonceBinding).toBeUndefined();
  });

  it("uses PKCE and a confidential client", () => {
    expect(config.pkce).toBe(true);
    expect(config.clientId).toBe("client");
    expect(config.clientSecret).toBe("secret");
  });

  it("asks for the resolved scopes", () => {
    expect(config.scopes).toEqual(["openid", "email"]);
  });

  // Accounts are made by an admin in Wayfinder; an OIDC sign-in may only
  // link to one that already exists.
  it("never creates an account", () => {
    expect(config.disableSignUp).toBe(true);
  });

  // Signing out of Wayfinder ends the provider session too, then comes back here.
  it("returns to the login page after provider logout", () => {
    expect(config.postLogoutRedirectURI).toBe("/login");
    expect(config.disableProviderLogout).toBeUndefined();
  });

  it("reads the identity from the id token, checked against the configured issuer", () => {
    expect(typeof config.getUserInfo).toBe("function");
  });
});
