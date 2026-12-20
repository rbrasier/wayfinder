import { describe, expect, it, vi } from "vitest";
import { createDefaultAuthConfig, type AuthConfig, type OidcSettings } from "@wayfinder/domain";
import { probeAuthOidc } from "./oidc-connectivity-probe";

const issuer = "https://login.example.com/realms/wayfinder";
const oidc: OidcSettings = {
  issuer,
  clientId: "wayfinder",
  clientSecret: "super-secret",
  scopes: "",
  displayName: "SSO",
};
const enabled: AuthConfig = { ...createDefaultAuthConfig(), oidcEnabled: true, oidc };

const discovery = {
  issuer,
  token_endpoint: `${issuer}/protocol/openid-connect/token`,
  jwks_uri: `${issuer}/protocol/openid-connect/certs`,
};

const json = (body: unknown, status = 200): Response =>
  ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

// Discovery, then the keys, then the token endpoint's answer to a bogus code.
const fetchAnswering = (tokenAnswer: Response, overrides: { discovery?: unknown; jwks?: unknown } = {}) =>
  vi
    .fn()
    .mockResolvedValueOnce(json(overrides.discovery ?? discovery))
    .mockResolvedValueOnce(json(overrides.jwks ?? { keys: [{ kid: "k1" }] }))
    .mockResolvedValueOnce(tokenAnswer);

describe("probeAuthOidc", () => {
  it("skips when OIDC sign-in is not enabled", async () => {
    const fetchFn = vi.fn();

    const result = await probeAuthOidc({ ...enabled, oidcEnabled: false }, { fetchFn });

    expect(result).toMatchObject({ target: "auth-oidc", ok: false, skipped: true });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("skips when the credentials are incomplete", async () => {
    const fetchFn = vi.fn();

    const result = await probeAuthOidc({ ...enabled, oidc: { ...oidc, clientSecret: "" } }, { fetchFn });

    expect(result).toMatchObject({ skipped: true, message: "OpenID Connect credentials are incomplete" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  // The issuer decides who is believed: an unacceptable one is never contacted.
  it("fails without a request when the issuer is outside the allowlist", async () => {
    const fetchFn = vi.fn();

    const result = await probeAuthOidc(enabled, { fetchFn, allowedIssuers: ["https://other.example.com"] });

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/allowed issuers/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("passes when discovery, keys and the client credentials all check out", async () => {
    const fetchFn = fetchAnswering(json({ error: "invalid_grant" }, 400));

    const result = await probeAuthOidc(enabled, { fetchFn });

    expect(result).toMatchObject({ target: "auth-oidc", ok: true, message: "Issuer reachable and credentials accepted" });
    expect(fetchFn.mock.calls[0][0]).toBe(`${issuer}/.well-known/openid-configuration`);
    expect(fetchFn.mock.calls[1][0]).toBe(discovery.jwks_uri);
    expect(fetchFn.mock.calls[2][0]).toBe(discovery.token_endpoint);
  });

  // client_secret_post, as Better Auth's generic provider sends it, with a code
  // no provider could have issued — so nobody is signed in.
  it("authenticates the way sign-in does, with a code that cannot be redeemed", async () => {
    const fetchFn = fetchAnswering(json({ error: "invalid_grant" }, 400));

    await probeAuthOidc(enabled, { fetchFn });

    const body = new URLSearchParams(String(fetchFn.mock.calls[2][1].body));
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("client_id")).toBe("wayfinder");
    expect(body.get("client_secret")).toBe("super-secret");
    expect(body.get("code")).toMatch(/^wayfinder-connectivity-test-/);
  });

  it.each([
    ["invalid_client in the body", json({ error: "invalid_client" }, 400)],
    ["HTTP 401", json({}, 401)],
  ])("reports rejected credentials on %s", async (_label, answer) => {
    const result = await probeAuthOidc(enabled, { fetchFn: fetchAnswering(answer) });

    expect(result).toMatchObject({ ok: false, message: "The provider rejected the client ID or secret" });
  });

  it("reports any other token-endpoint error by its code only", async () => {
    const answer = json({ error: "unauthorized_client", error_description: "echoes super-secret" }, 400);

    const result = await probeAuthOidc(enabled, { fetchFn: fetchAnswering(answer) });

    expect(result.ok).toBe(false);
    expect(result.message).toBe("Token endpoint answered unauthorized_client");
    expect(result.message).not.toContain("super-secret");
  });

  // Sign-in rejects every token whose iss differs from the configured issuer.
  it("fails when discovery names a different issuer", async () => {
    const fetchFn = fetchAnswering(json({}, 400), { discovery: { ...discovery, issuer: "https://elsewhere" } });

    const result = await probeAuthOidc(enabled, { fetchFn });

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/names a different issuer/);
  });

  it("fails when discovery has no token endpoint or keys URL", async () => {
    const fetchFn = fetchAnswering(json({}, 400), { discovery: { issuer } });

    const result = await probeAuthOidc(enabled, { fetchFn });

    expect(result.message).toBe("Discovery document has no token endpoint or keys URL");
  });

  it("fails when the keys URL publishes no signing keys", async () => {
    const fetchFn = fetchAnswering(json({}, 400), { jwks: { keys: [] } });

    const result = await probeAuthOidc(enabled, { fetchFn });

    expect(result.message).toBe("The provider publishes no signing keys");
  });

  it("reports a sanitised status when the issuer cannot be discovered", async () => {
    const fetchFn = vi.fn().mockResolvedValue(json({}, 404));

    const result = await probeAuthOidc(enabled, { fetchFn });

    expect(result).toMatchObject({ ok: false, message: "Discovery failed: HTTP 404" });
  });

  it("reports a network failure without throwing", async () => {
    const fetchFn = vi.fn().mockRejectedValue(Object.assign(new Error("boom"), { code: "ECONNREFUSED" }));

    const result = await probeAuthOidc(enabled, { fetchFn });

    expect(result).toMatchObject({ ok: false, message: "Discovery failed: ECONNREFUSED" });
  });
});
