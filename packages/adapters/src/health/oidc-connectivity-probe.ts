import { randomUUID } from "node:crypto";
import {
  isOidcConfigured,
  normaliseOidcIssuer,
  oidcIssuerProblem,
  type AuthConfig,
  type ConnectivityResult,
} from "@wayfinder/domain";
import { DEFAULT_PROBE_TIMEOUT_MS, sanitizeCause } from "./connectivity-probes";

export interface OidcProbeDeps {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  // OIDC_ALLOWED_ISSUERS; null leaves the issuer to the admin.
  allowedIssuers?: readonly string[] | null;
}

type JsonOutcome =
  | { ok: true; status: number; body: Record<string, unknown> }
  | { ok: false; message: string };

const fetchJson = async (
  url: string,
  init: RequestInit,
  deps: { fetchFn: typeof fetch; timeoutMs: number },
): Promise<JsonOutcome> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
  try {
    const response = await deps.fetchFn(url, { ...init, signal: controller.signal });
    const body = (await response.json().catch(() => ({}))) as unknown;
    const record = body !== null && typeof body === "object" ? (body as Record<string, unknown>) : {};
    return { ok: true, status: response.status, body: record };
  } catch (cause) {
    if (controller.signal.aborted) return { ok: false, message: `Timed out after ${deps.timeoutMs}ms` };
    return { ok: false, message: sanitizeCause(cause) };
  } finally {
    clearTimeout(timer);
  }
};

const isSuccess = (status: number): boolean => status >= 200 && status < 300;

/**
 * Proves an OpenID Connect configuration can sign people in, without signing
 * anyone in: the issuer's discovery document names the configured issuer, it
 * publishes signing keys, and its token endpoint accepts the client.
 *
 * The credential check redeems an authorization code no provider could have
 * issued. RFC 6749 §5.2 answers a bad client with `invalid_client` before it
 * looks at the code, and a good one with `invalid_grant`. Unlike the
 * client-credentials grant the Entra probe uses, every provider supports the
 * code grant sign-in itself relies on. It authenticates with client_secret_post,
 * as Better Auth's generic provider does.
 */
export const probeAuthOidc = async (
  config: AuthConfig,
  deps: OidcProbeDeps = {},
): Promise<ConnectivityResult> => {
  const target = "auth-oidc" as const;
  if (!config.oidcEnabled) {
    return { target, ok: false, skipped: true, message: "OpenID Connect sign-in is not enabled" };
  }
  if (!isOidcConfigured(config.oidc)) {
    return { target, ok: false, skipped: true, message: "OpenID Connect credentials are incomplete" };
  }
  const issuerProblem = oidcIssuerProblem(config.oidc.issuer, deps.allowedIssuers ?? null);
  if (issuerProblem) return { target, ok: false, message: issuerProblem };

  const http = { fetchFn: deps.fetchFn ?? fetch, timeoutMs: deps.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS };
  const issuer = normaliseOidcIssuer(config.oidc.issuer);
  const start = Date.now();
  const failed = (message: string): ConnectivityResult => ({
    target,
    ok: false,
    latencyMs: Date.now() - start,
    message,
  });

  const discovery = await fetchJson(`${issuer}/.well-known/openid-configuration`, { method: "GET" }, http);
  if (!discovery.ok) return failed(`Discovery failed: ${discovery.message}`);
  if (!isSuccess(discovery.status)) return failed(`Discovery failed: HTTP ${discovery.status}`);

  const { token_endpoint: tokenEndpoint, jwks_uri: jwksUri } = discovery.body;
  if (typeof discovery.body.issuer !== "string" || normaliseOidcIssuer(discovery.body.issuer) !== issuer) {
    return failed("Discovery document names a different issuer, so every sign-in would be refused");
  }
  if (typeof tokenEndpoint !== "string" || typeof jwksUri !== "string") {
    return failed("Discovery document has no token endpoint or keys URL");
  }

  const keys = await fetchJson(jwksUri, { method: "GET" }, http);
  if (!keys.ok) return failed(`Fetching signing keys failed: ${keys.message}`);
  if (!isSuccess(keys.status)) return failed(`Fetching signing keys failed: HTTP ${keys.status}`);
  if (!Array.isArray(keys.body.keys) || keys.body.keys.length === 0) {
    return failed("The provider publishes no signing keys");
  }

  const token = await fetchJson(
    tokenEndpoint,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: `wayfinder-connectivity-test-${randomUUID()}`,
        redirect_uri: `${issuer}/wayfinder-connectivity-test`,
        client_id: config.oidc.clientId,
        client_secret: config.oidc.clientSecret,
      }).toString(),
    },
    http,
  );
  if (!token.ok) return failed(`Token endpoint unreachable: ${token.message}`);

  // The error code only: descriptions can echo the request back.
  const errorCode = typeof token.body.error === "string" ? token.body.error : null;
  if (errorCode === "invalid_client" || token.status === 401) {
    return failed("The provider rejected the client ID or secret");
  }
  if (errorCode !== "invalid_grant") {
    return failed(`Token endpoint answered ${errorCode ?? `HTTP ${token.status}`}`);
  }
  return {
    target,
    ok: true,
    latencyMs: Date.now() - start,
    message: "Issuer reachable and credentials accepted",
  };
};
