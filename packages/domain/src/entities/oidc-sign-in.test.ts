import { describe, expect, it } from "vitest";
import {
  DEFAULT_OIDC_DISPLAY_NAME,
  createDefaultOidcSettings,
  isOidcConfigured,
  isOidcUsable,
  normaliseOidcIssuer,
  oidcIssuerProblem,
  type OidcSettings,
} from "./oidc-sign-in";

const issuer = "https://login.example.com";
const complete: OidcSettings = {
  issuer,
  clientId: "client",
  clientSecret: "secret",
  scopes: "",
  displayName: "Okta",
};

describe("createDefaultOidcSettings", () => {
  it("starts blank with the generic button label", () => {
    expect(createDefaultOidcSettings()).toEqual({
      issuer: "",
      clientId: "",
      clientSecret: "",
      scopes: "",
      displayName: DEFAULT_OIDC_DISPLAY_NAME,
    });
  });
});

describe("isOidcConfigured", () => {
  it("is true only when issuer, client id and secret are all present", () => {
    expect(isOidcConfigured(complete)).toBe(true);
    expect(isOidcConfigured({ ...complete, issuer: "" })).toBe(false);
    expect(isOidcConfigured({ ...complete, clientId: "" })).toBe(false);
    expect(isOidcConfigured({ ...complete, clientSecret: "" })).toBe(false);
  });
});

describe("normaliseOidcIssuer", () => {
  // A trailing slash would fail the id token's exact iss comparison.
  it("trims whitespace and drops trailing slashes", () => {
    expect(normaliseOidcIssuer(` ${issuer}/ `)).toBe(issuer);
  });
});

describe("oidcIssuerProblem", () => {
  it("accepts an https issuer when no allowlist is set", () => {
    expect(oidcIssuerProblem(issuer, null)).toBeNull();
  });

  it("reports an issuer that is not a URL", () => {
    expect(oidcIssuerProblem("login.example.com", null)).toMatch(/not a URL/);
  });

  // The issuer decides where sign-in tokens come from; plain http would let
  // anyone on the path mint them.
  it("reports a plain-http issuer on a network host", () => {
    expect(oidcIssuerProblem("http://login.example.com", null)).toMatch(/https/);
  });

  // The local and CI mock provider has no TLS; loopback traffic never leaves the host.
  it.each(["http://localhost:4001/oidc", "http://127.0.0.1:4001/oidc", "http://[::1]:4001/oidc"])(
    "accepts a plain-http issuer on a loopback host: %s",
    (loopbackIssuer) => {
      expect(oidcIssuerProblem(loopbackIssuer, null)).toBeNull();
    },
  );

  it("rejects a host that only starts with localhost", () => {
    expect(oidcIssuerProblem("http://localhost.example.com", null)).toMatch(/https/);
  });

  it("accepts an issuer on the allowlist, ignoring a trailing slash on either side", () => {
    expect(oidcIssuerProblem(`${issuer}/`, [issuer])).toBeNull();
    expect(oidcIssuerProblem(issuer, [`${issuer}/`])).toBeNull();
  });

  // The allowlist is what stops an admin pointing sign-in at a provider they run.
  it("reports an issuer that is not on the allowlist", () => {
    expect(oidcIssuerProblem("https://evil.example.com", [issuer])).toMatch(/not one of the allowed issuers/);
  });
});

describe("isOidcUsable", () => {
  it("is true when enabled, fully configured and the issuer is acceptable", () => {
    expect(isOidcUsable({ oidcEnabled: true, oidc: complete }, null)).toBe(true);
  });

  it("is false when switched off, however complete the settings", () => {
    expect(isOidcUsable({ oidcEnabled: false, oidc: complete }, null)).toBe(false);
  });

  it("is false when enabled but missing a credential (fail closed)", () => {
    expect(isOidcUsable({ oidcEnabled: true, oidc: { ...complete, clientSecret: "" } }, null)).toBe(false);
  });

  // An allowlist tightened after the issuer was saved turns sign-in off rather
  // than leaving the old issuer trusted.
  it("is false when the stored issuer has fallen off the allowlist", () => {
    expect(isOidcUsable({ oidcEnabled: true, oidc: complete }, ["https://other.example.com"])).toBe(false);
  });
});
