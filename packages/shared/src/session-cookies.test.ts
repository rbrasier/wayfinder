import { describe, expect, it } from "vitest";
import { pickSessionCookies } from "./session-cookies";

describe("pickSessionCookies", () => {
  it("keeps the session and simulation cookies, exactly as they were sent", () => {
    const header = "theme=dark; __Secure-better-auth.session_token=ab%2Bc.d%3D; wf.impersonation=x.y; ga=1";

    expect(pickSessionCookies(header)).toBe("__Secure-better-auth.session_token=ab%2Bc.d%3D; wf.impersonation=x.y");
  });

  it("does not mistake a similar name for a session cookie", () => {
    expect(pickSessionCookies("not-better-auth.session_token=1; wf.impersonation2=2")).toBeNull();
  });

  it("is null when nobody is signed in", () => {
    expect(pickSessionCookies(null)).toBeNull();
    expect(pickSessionCookies("theme=dark")).toBeNull();
  });
});
