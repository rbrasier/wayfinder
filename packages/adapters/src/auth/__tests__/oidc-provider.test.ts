import { describe, expect, it } from "vitest";
import { OIDC_PROVIDER_ID, oidcOAuthConfig, oidcProviderFor } from "../oidc-provider";

const issuer = "https://login.example.com";
const complete = { issuer, clientId: "client", clientSecret: "secret" };

describe("oidcProviderFor", () => {
  it("turns the provider on when issuer, client id and secret are all set", () => {
    expect(oidcProviderFor(complete)).toEqual({
      status: "on",
      provider: { issuer, clientId: "client", clientSecret: "secret", scopes: ["openid", "email", "profile"] },
    });
  });

  it("drops a trailing slash from the issuer, which would otherwise fail the iss check", () => {
    const resolution = oidcProviderFor({ ...complete, issuer: `${issuer}/` });

    expect(resolution.status === "on" && resolution.provider.issuer).toBe(issuer);
  });

  it("is off, with nothing to report, when none of the settings is present", () => {
    expect(oidcProviderFor({})).toEqual({ status: "off" });
  });

  // A half-filled block is an operator mistake; staying silent hides it.
  it.each([
    { issuer: undefined, clientId: "client", clientSecret: "secret" },
    { issuer, clientId: undefined, clientSecret: "secret" },
    { issuer, clientId: "client", clientSecret: undefined },
    { issuer, clientId: "", clientSecret: "secret" },
  ])("reports a partial configuration as invalid (fail closed): %o", (settings) => {
    const resolution = oidcProviderFor(settings);

    expect(resolution.status).toBe("invalid");
    expect(resolution.status === "invalid" && resolution.reason).toMatch(/OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET/);
  });

  // The issuer decides where sign-in tokens come from; plain http would let
  // anyone on the path mint them.
  it("reports a plain-http issuer on a network host as invalid", () => {
    const resolution = oidcProviderFor({ ...complete, issuer: "http://login.example.com" });

    expect(resolution.status).toBe("invalid");
    expect(resolution.status === "invalid" && resolution.reason).toMatch(/https/);
  });

  // The local and CI mock provider has no TLS; loopback traffic never leaves the host.
  it.each(["http://localhost:4001/oidc", "http://127.0.0.1:4001/oidc", "http://[::1]:4001/oidc"])(
    "accepts a plain-http issuer on a loopback host: %s",
    (loopbackIssuer) => {
      expect(oidcProviderFor({ ...complete, issuer: loopbackIssuer }).status).toBe("on");
    },
  );

  it("rejects a host that only starts with localhost", () => {
    expect(oidcProviderFor({ ...complete, issuer: "http://localhost.example.com" }).status).toBe("invalid");
  });

  it("reports an issuer that is not a URL as invalid", () => {
    expect(oidcProviderFor({ ...complete, issuer: "login.example.com" }).status).toBe("invalid");
  });

  // OIDC_SCOPES adds to the defaults; replacing them would drop the email claim
  // that account linking depends on.
  it("adds requested scopes to openid, email and profile without duplicates", () => {
    const resolution = oidcProviderFor({ ...complete, scopes: "groups, email offline_access" });

    expect(resolution.status === "on" && resolution.provider.scopes).toEqual([
      "openid",
      "email",
      "profile",
      "groups",
      "offline_access",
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
