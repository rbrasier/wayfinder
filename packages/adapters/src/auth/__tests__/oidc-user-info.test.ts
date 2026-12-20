import { describe, expect, it } from "vitest";
import { oidcUserInfoFromIdToken } from "../oidc-user-info";

const issuer = "https://login.example.com";

const idTokenWith = (claims: Record<string, unknown>): string =>
  `${Buffer.from(JSON.stringify({ alg: "RS256" })).toString("base64url")}.${Buffer.from(
    JSON.stringify(claims),
  ).toString("base64url")}.signature`;

const baseClaims = {
  iss: issuer,
  sub: "subject-1",
  email: "Dana@Example.com",
  email_verified: true,
  name: "Dana Smith",
};

describe("oidcUserInfoFromIdToken", () => {
  it("reads the identity from the id token", () => {
    const userInfo = oidcUserInfoFromIdToken({ idToken: idTokenWith(baseClaims) }, issuer);

    expect(userInfo?.id).toBe("subject-1");
    expect(userInfo?.email).toBe("dana@example.com");
    expect(userInfo?.emailVerified).toBe(true);
    expect(userInfo?.name).toBe("Dana Smith");
  });

  // Better Auth links a sign-in to an existing account only when this is true.
  // An address the provider never verified is the takeover vector.
  it.each([
    { email_verified: false },
    { email_verified: "false" },
    { email_verified: undefined },
    { email_verified: "yes" },
  ])("treats anything but an explicit true as unverified: %o", (claim) => {
    const userInfo = oidcUserInfoFromIdToken({ idToken: idTokenWith({ ...baseClaims, ...claim }) }, issuer);

    expect(userInfo?.emailVerified).toBe(false);
  });

  // Some providers serialise booleans as strings.
  it("accepts the string true", () => {
    const userInfo = oidcUserInfoFromIdToken(
      { idToken: idTokenWith({ ...baseClaims, email_verified: "true" }) },
      issuer,
    );

    expect(userInfo?.emailVerified).toBe(true);
  });

  // Better Auth verifies the token against the issuer the discovery document
  // names; OIDC Discovery §4.3 requires that to be the configured one too.
  it("refuses a token whose issuer is not the configured one", () => {
    expect(
      oidcUserInfoFromIdToken({ idToken: idTokenWith({ ...baseClaims, iss: "https://other.example.com" }) }, issuer),
    ).toBeNull();
  });

  it("refuses a token with no email, which nothing could link by", () => {
    const { email: _email, ...withoutEmail } = baseClaims;

    expect(oidcUserInfoFromIdToken({ idToken: idTokenWith(withoutEmail) }, issuer)).toBeNull();
  });

  it("refuses a token with no subject", () => {
    const { sub: _sub, ...withoutSubject } = baseClaims;

    expect(oidcUserInfoFromIdToken({ idToken: idTokenWith(withoutSubject) }, issuer)).toBeNull();
  });

  it("refuses a sign-in that returned no id token", () => {
    expect(oidcUserInfoFromIdToken({}, issuer)).toBeNull();
  });

  it("falls back to the email for the name", () => {
    const { name: _name, ...withoutName } = baseClaims;

    expect(oidcUserInfoFromIdToken({ idToken: idTokenWith(withoutName) }, issuer)?.name).toBe("dana@example.com");
  });
});
