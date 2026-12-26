import { domainError, err, ok, type SystemSetting } from "@wayfinder/domain";
import { describe, expect, it, vi } from "vitest";
import {
  parseTrustedProxies,
  resolveVisitorAddressSource,
  readRegistrationEnabled,
  resolvePkiEnv,
  warnOnRejectedProxyEntries,
} from "./container-auth";

const env = (overrides: Record<string, unknown> = {}) =>
  ({
    AUTH_METHOD: "email-password",
    PKI_SESSION_TTL_HOURS: 8,
    ...overrides,
  }) as Parameters<typeof resolvePkiEnv>[0];

describe("resolvePkiEnv", () => {
  it("keeps addresses and reports the gate as satisfied", () => {
    const resolved = resolvePkiEnv(env({ PKI_TRUSTED_PROXY_IPS: "127.0.0.1, 10.0.0.4" }));

    expect(resolved.trustedProxyIps).toEqual(["127.0.0.1", "10.0.0.4"]);
    expect(resolved.envDefaults.hasTrustedProxies).toBe(true);
  });

  // The reported trap: "localhost" looks right in a .env, but the check
  // compares against a source IP, so it can never match.
  it("drops a hostname and names it as rejected", () => {
    const resolved = resolvePkiEnv(env({ PKI_TRUSTED_PROXY_IPS: "127.0.0.1,localhost" }));

    expect(resolved.trustedProxyIps).toEqual(["127.0.0.1"]);
    expect(resolved.rejectedProxyEntries).toEqual(["localhost"]);
  });

  it("does not count a list of only hostnames as a satisfied gate", () => {
    const resolved = resolvePkiEnv(env({ PKI_TRUSTED_PROXY_IPS: "localhost,proxy.internal" }));

    expect(resolved.envDefaults.hasTrustedProxies).toBe(false);
    expect(resolved.rejectedProxyEntries).toEqual(["localhost", "proxy.internal"]);
  });

  it("ignores blank entries rather than reporting them as rejected", () => {
    const resolved = resolvePkiEnv(env({ PKI_TRUSTED_PROXY_IPS: "127.0.0.1, ," }));

    expect(resolved.trustedProxyIps).toEqual(["127.0.0.1"]);
    expect(resolved.rejectedProxyEntries).toEqual([]);
  });

  it("accepts IPv6", () => {
    const resolved = resolvePkiEnv(env({ PKI_TRUSTED_PROXY_IPS: "::1" }));

    expect(resolved.trustedProxyIps).toEqual(["::1"]);
  });

  it("treats an unset variable as an unsatisfied gate", () => {
    const resolved = resolvePkiEnv(env());

    expect(resolved.trustedProxyIps).toEqual([]);
    expect(resolved.envDefaults.hasTrustedProxies).toBe(false);
  });

  it("seeds pkiEnabled from AUTH_METHOD naming PKI", () => {
    expect(resolvePkiEnv(env({ AUTH_METHOD: "pki" })).authMethodNamesPki).toBe(true);
    expect(resolvePkiEnv(env({ AUTH_METHOD: "pki-and-email-password" })).authMethodNamesPki).toBe(
      true,
    );
    expect(resolvePkiEnv(env()).authMethodNamesPki).toBe(false);
  });
});

describe("warnOnRejectedProxyEntries", () => {
  it("names the ignored entries and says what to use instead", () => {
    const logger = { warn: vi.fn() };

    warnOnRejectedProxyEntries(logger, ["localhost"]);

    const message = logger.warn.mock.calls[0]?.[0] as string;
    expect(message).toContain("localhost");
    expect(message).toContain("source IP");
  });

  it("stays quiet when every entry parsed", () => {
    const logger = { warn: vi.fn() };

    warnOnRejectedProxyEntries(logger, []);

    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe("readRegistrationEnabled", () => {
  const storing = (value: string | null) => ({
    get: async () => ok(value === null ? null : ({ value } as SystemSetting)),
  });

  it("is on until an admin has turned it off", async () => {
    expect(await readRegistrationEnabled(storing(null))).toEqual(ok(true));
    expect(await readRegistrationEnabled(storing("true"))).toEqual(ok(true));
  });

  it("is off once an admin has turned it off", async () => {
    expect(await readRegistrationEnabled(storing("false"))).toEqual(ok(false));
  });

  it("passes on a failed read instead of guessing", async () => {
    const failure = err(domainError("INFRA_FAILURE", "settings unavailable"));

    expect(await readRegistrationEnabled({ get: async () => failure })).toEqual(failure);
  });
});

describe("parseTrustedProxies", () => {
  it("splits on commas and whitespace", () => {
    expect(parseTrustedProxies("10.0.0.0/8, 192.0.2.4\nfd00::/8")).toEqual([
      "10.0.0.0/8",
      "192.0.2.4",
      "fd00::/8",
    ]);
  });

  it("trusts nothing when unset or blank", () => {
    expect(parseTrustedProxies(undefined)).toEqual([]);
    expect(parseTrustedProxies(" , ")).toEqual([]);
  });
});

describe("resolveVisitorAddressSource", () => {
  it("reads Railway's own header on Railway", () => {
    expect(resolveVisitorAddressSource({ RAILWAY_PROJECT_ID: "project" })).toEqual({
      clientIpHeader: "x-real-ip",
    });
  });

  it("does not believe that header anywhere else, where a visitor could send it", () => {
    expect(resolveVisitorAddressSource({})).toEqual({});
  });

  it("prefers the operator's list of proxies, on Railway too", () => {
    expect(
      resolveVisitorAddressSource({
        RAILWAY_PROJECT_ID: "project",
        TRUSTED_PROXY_IPS: "192.0.2.0/24",
      }),
    ).toEqual({ trustedProxies: ["192.0.2.0/24"] });
  });
});
