import { describe, expect, it } from "vitest";
import { signOutDestination } from "./sign-out-destination";

describe("signOutDestination", () => {
  // An OIDC user's provider session would otherwise sign them straight back in.
  it("goes to the provider's logout URL when sign-out returns one", () => {
    expect(
      signOutDestination({ url: "https://login.example.com/logout?id_token_hint=abc" }),
    ).toBe("https://login.example.com/logout?id_token_hint=abc");
  });

  it("goes to the login page when there is no provider logout", () => {
    expect(signOutDestination({})).toBe("/login");
    expect(signOutDestination(null)).toBe("/login");
  });

  it.each(["javascript:alert(1)", "data:text/html,hi", "not a url"])(
    "never navigates to a non-http URL: %s",
    (url) => {
      expect(signOutDestination({ url })).toBe("/login");
    },
  );
});
