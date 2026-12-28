import { describe, expect, it } from "vitest";
import { restoreVisitorHeaders, sealVisitorHeaders } from "./visitor-headers";

describe("visitor headers across the UI and backend", () => {
  it("carries the visitor's address and certificate through a hop that rewrites them", () => {
    const sealed = sealVisitorHeaders(
      new Headers({
        "x-forwarded-for": "203.0.113.7",
        "x-ssl-client-verified": "SUCCESS",
        "x-ssl-client-subject-dn": "CN=Ada",
      }),
    );
    sealed.set("x-forwarded-for", "10.0.0.5");

    const restored = restoreVisitorHeaders(sealed, true);

    expect(restored.get("x-forwarded-for")).toBe("203.0.113.7");
    expect(restored.get("x-ssl-client-verified")).toBe("SUCCESS");
    expect(restored.get("x-ssl-client-subject-dn")).toBe("CN=Ada");
  });

  it("drops sealed headers a visitor wrote themselves", () => {
    const sealed = sealVisitorHeaders(
      new Headers({ "x-wayfinder-visitor-x-ssl-client-verified": "SUCCESS" }),
    );

    const restored = restoreVisitorHeaders(sealed, true);

    expect(restored.has("x-ssl-client-verified")).toBe(false);
  });

  it("removes an address added between the tiers when the visitor had none", () => {
    const sealed = sealVisitorHeaders(new Headers({ cookie: "a=1" }));
    sealed.set("x-forwarded-for", "10.0.0.5");

    const restored = restoreVisitorHeaders(sealed, true);

    expect(restored.has("x-forwarded-for")).toBe(false);
    expect(restored.get("cookie")).toBe("a=1");
  });

  it("believes no identity header, sealed or plain, from an untrusted caller", () => {
    const restored = restoreVisitorHeaders(
      new Headers({
        "x-forwarded-for": "203.0.113.7",
        "x-ssl-client-verified": "SUCCESS",
        "x-wayfinder-visitor-x-ssl-client-verified": "SUCCESS",
      }),
      false,
    );

    expect([...restored.keys()]).toEqual([]);
  });

  it("leaves Wayfinder's own webhook signature header alone", () => {
    const sealed = sealVisitorHeaders(new Headers({ "x-wayfinder-signature": "sha256=abc" }));

    expect(restoreVisitorHeaders(sealed, true).get("x-wayfinder-signature")).toBe("sha256=abc");
  });
});
