import { describe, expect, it, vi } from "vitest";

// Better Auth reads NODE_ENV once, when it is imported: outside production it
// reports a caller it cannot place as localhost.
vi.hoisted(() => {
  process.env.NODE_ENV = "production";
  delete process.env.TEST;
});

import { resolveVisitorAddress, UNKNOWN_VISITOR_ADDRESS } from "../visitor-address";

const forwardedFor = (value: string): Headers => new Headers({ "x-forwarded-for": value });

describe("resolveVisitorAddress", () => {
  it("reads a single address", () => {
    expect(resolveVisitorAddress(forwardedFor("203.0.113.7"), {})).toBe("203.0.113.7");
  });

  it("believes only the entry the nearest proxy added when no proxies are listed", () => {
    expect(resolveVisitorAddress(forwardedFor("192.0.2.1, 203.0.113.7"), {})).toBe("203.0.113.7");
  });

  it("skips the listed proxies and ignores what the visitor put in front", () => {
    const headers = forwardedFor("192.0.2.1, 203.0.113.7, 10.0.0.5");

    expect(resolveVisitorAddress(headers, { trustedProxies: ["10.0.0.0/8"] })).toBe("203.0.113.7");
  });

  it("reads the platform's own header when one is named", () => {
    const headers = new Headers({
      "x-forwarded-for": "192.0.2.1, 198.51.100.4",
      "x-real-ip": "203.0.113.7",
    });

    expect(resolveVisitorAddress(headers, { clientIpHeader: "x-real-ip" })).toBe("203.0.113.7");
  });

  it("does not believe X-Real-IP unless it is named", () => {
    const headers = new Headers({ "x-real-ip": "203.0.113.7" });

    expect(resolveVisitorAddress(headers, {})).toBe(UNKNOWN_VISITOR_ADDRESS);
  });

  it("counts one IPv6 network as one visitor", () => {
    const first = resolveVisitorAddress(forwardedFor("2001:db8:1:2::1"), {});
    const second = resolveVisitorAddress(forwardedFor("2001:db8:1:2:ffff::9"), {});

    expect(first).toBe(second);
  });

  // Azure Application Gateway forwards the port, which changes per connection.
  it("ignores a port after the address", () => {
    expect(resolveVisitorAddress(forwardedFor("203.0.113.7:50123"), {})).toBe("203.0.113.7");
  });

  it("gives everyone it cannot place one shared address", () => {
    expect(resolveVisitorAddress(new Headers(), {})).toBe(UNKNOWN_VISITOR_ADDRESS);
    expect(resolveVisitorAddress(forwardedFor("192.0.2.1, not-an-address"), {})).toBe(
      UNKNOWN_VISITOR_ADDRESS,
    );
  });
});
