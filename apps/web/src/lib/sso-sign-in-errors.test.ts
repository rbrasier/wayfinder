import { describe, expect, it } from "vitest";
import { OIDC_ERROR_CALLBACK_URL, oidcSignInErrorMessage } from "./sso-sign-in-errors";

describe("oidcSignInErrorMessage", () => {
  // Sign-up is off for OIDC: the person has an account with the identity
  // provider but no Wayfinder one yet, and only an administrator can fix that.
  it("tells someone with no Wayfinder account to ask an administrator", () => {
    const message = oidcSignInErrorMessage("oidc", "signup_disabled");

    expect(message).toMatch(/no Wayfinder account/i);
    expect(message).toMatch(/administrator/i);
  });

  // OIDC is not trusted to link by email, so Better Auth refuses the link when
  // the provider has not verified the address; the account itself exists.
  it("tells someone whose address the provider has not verified to verify it", () => {
    const message = oidcSignInErrorMessage("oidc", "account_not_linked");

    expect(message).toMatch(/not verified your email address/i);
    expect(message).not.toMatch(/no Wayfinder account/i);
  });

  // The code comes from the URL, so it is never shown; an unknown one gets a
  // fixed message rather than a silent form after a failed redirect.
  it("gives a fixed message for any other code, without echoing it", () => {
    const message = oidcSignInErrorMessage("oidc", "<script>alert(1)</script>");

    expect(message).toMatch(/did not complete/i);
    expect(message).not.toContain("script");
  });

  it("does not resolve a code through the object prototype", () => {
    expect(oidcSignInErrorMessage("oidc", "constructor")).toMatch(/did not complete/i);
    expect(oidcSignInErrorMessage("oidc", "__proto__")).toMatch(/did not complete/i);
  });

  it("ignores an error that did not come back from an OIDC sign-in", () => {
    expect(oidcSignInErrorMessage(null, "signup_disabled")).toBeNull();
    expect(oidcSignInErrorMessage("other", "signup_disabled")).toBeNull();
  });

  it("ignores an OIDC return with no error", () => {
    expect(oidcSignInErrorMessage("oidc", null)).toBeNull();
  });

  it("returns to the login page marked as an OIDC sign-in", () => {
    expect(OIDC_ERROR_CALLBACK_URL).toBe("/login?sso=oidc");
  });
});
