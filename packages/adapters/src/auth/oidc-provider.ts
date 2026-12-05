import type { GenericOAuthConfig } from "better-auth/plugins/generic-oauth";
import { oidcUserInfoFromIdToken } from "./oidc-user-info";

export const OIDC_PROVIDER_ID = "oidc";

export interface OidcProviderOptions {
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly scopes: readonly string[];
}

export interface OidcSettings {
  readonly issuer?: string | undefined;
  readonly clientId?: string | undefined;
  readonly clientSecret?: string | undefined;
  // Space or comma separated, added to the defaults.
  readonly scopes?: string | undefined;
}

export type OidcResolution =
  | { readonly status: "off" }
  | { readonly status: "invalid"; readonly reason: string }
  | { readonly status: "on"; readonly provider: OidcProviderOptions };

const DEFAULT_SCOPES = ["openid", "email", "profile"] as const;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

// https everywhere, except plain http on a loopback host for the local and CI
// mock provider: that traffic never leaves the machine.
const issuerProblem = (issuer: string): string | null => {
  let parsed: URL;
  try {
    parsed = new URL(issuer);
  } catch {
    return "OIDC_ISSUER is not a URL";
  }
  if (parsed.protocol === "https:") return null;
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)) return null;
  return "OIDC_ISSUER must be an https URL";
};

/**
 * Resolves OIDC sign-in from the environment. Fails closed: a partial setting
 * or an unsafe issuer turns it off, and says why so the caller can log it.
 *
 * Env-only by design, like ENTRA_AUTHORITY: sign-in links accounts by email,
 * so whoever can repoint the issuer can sign in as anyone. That must take a
 * deployment change, not an admin setting.
 */
export const oidcProviderFor = (settings: OidcSettings): OidcResolution => {
  const { issuer, clientId, clientSecret } = settings;
  if (!issuer && !clientId && !clientSecret) return { status: "off" };
  if (!issuer || !clientId || !clientSecret) {
    return {
      status: "invalid",
      reason: "OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET must all be set",
    };
  }

  const problem = issuerProblem(issuer);
  if (problem) return { status: "invalid", reason: problem };

  const requested = (settings.scopes ?? "").split(/[\s,]+/).filter((scope) => scope.length > 0);
  return {
    status: "on",
    provider: {
      issuer: issuer.replace(/\/$/, ""),
      clientId,
      clientSecret,
      scopes: [...new Set([...DEFAULT_SCOPES, ...requested])],
    },
  };
};

/**
 * Better Auth generic-oauth config for an OpenID Connect provider. Sign-up is
 * off: an admin creates the account in Wayfinder, and a sign-in whose verified
 * email matches links to it (see applyEntraPrecedence, which strips the
 * password at link time).
 *
 * The endpoints and JWKS come from the discovery document. Better Auth verifies
 * the id token's signature, audience and nonce, and skips the provider rather
 * than fall back to unverified decoding when discovery cannot supply them.
 * Sign-out redirects to the provider's end_session_endpoint when it has one.
 */
export const oidcOAuthConfig = (options: OidcProviderOptions): GenericOAuthConfig => ({
  providerId: OIDC_PROVIDER_ID,
  discoveryUrl: `${options.issuer}/.well-known/openid-configuration`,
  requireIdTokenVerification: true,
  clientId: options.clientId,
  clientSecret: options.clientSecret,
  scopes: [...options.scopes],
  pkce: true,
  disableSignUp: true,
  postLogoutRedirectURI: "/login",
  getUserInfo: async (tokens) => oidcUserInfoFromIdToken(tokens, options.issuer),
});
