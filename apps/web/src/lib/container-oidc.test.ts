import { describe, expect, it, vi } from "vitest";
import { resolveOidcSignIn } from "./container-oidc";

const configured = {
  OIDC_ISSUER: "https://login.example.com",
  OIDC_CLIENT_ID: "client",
  OIDC_CLIENT_SECRET: "secret",
};

describe("resolveOidcSignIn", () => {
  it("turns sign-in on under its display name", () => {
    const logger = { warn: vi.fn() };

    const oidc = resolveOidcSignIn({ ...configured, OIDC_DISPLAY_NAME: "Okta" }, logger);

    expect(oidc.enabled).toBe(true);
    expect(oidc.displayName).toBe("Okta");
    expect(oidc.provider?.issuer).toBe("https://login.example.com");
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("names the button SSO by default", () => {
    expect(resolveOidcSignIn(configured, { warn: vi.fn() }).displayName).toBe("SSO");
  });

  it("stays off without a word when nothing is configured", () => {
    const logger = { warn: vi.fn() };

    const oidc = resolveOidcSignIn({}, logger);

    expect(oidc.enabled).toBe(false);
    expect(oidc.provider).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  // Failing closed silently left an operator with no button and no reason.
  it("stays off and says why when the configuration is unusable", () => {
    const logger = { warn: vi.fn() };

    const oidc = resolveOidcSignIn({ ...configured, OIDC_ISSUER: "http://login.example.com" }, logger);

    expect(oidc.enabled).toBe(false);
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(logger.warn.mock.calls[0]?.[0]).toMatch(/OIDC sign-in is off: OIDC_ISSUER must be an https URL/);
  });
});
