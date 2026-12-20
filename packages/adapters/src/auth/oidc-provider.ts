import type { GenericOAuthConfig } from "better-auth/plugins/generic-oauth";
import {
  isOidcConfigured,
  normaliseOidcIssuer,
  oidcIssuerProblem,
  type AuthConfig,
} from "@wayfinder/domain";
import { oidcUserInfoFromIdToken } from "./oidc-user-info";

export const OIDC_PROVIDER_ID = "oidc";

export interface OidcProviderOptions {
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly scopes: readonly string[];
}

export type OidcResolution =
  | { readonly status: "off" }
  | { readonly status: "invalid"; readonly reason: string }
  | { readonly status: "on"; readonly provider: OidcProviderOptions };

const DEFAULT_SCOPES = ["openid", "email", "profile"] as const;

/**
 * OIDC_ALLOWED_ISSUERS, split on commas or whitespace. Null when unset or blank:
 * the deployment does not restrict which issuer an admin may configure.
 */
export const parseOidcAllowedIssuers = (raw: string | undefined): readonly string[] | null => {
  const issuers = (raw ?? "")
    .split(/[\s,]+/)
    .map(normaliseOidcIssuer)
    .filter((issuer) => issuer.length > 0);
  return issuers.length > 0 ? issuers : null;
};

/**
 * Resolves OIDC sign-in from the stored auth config. Fails closed: an enabled
 * but partial setting, an unsafe issuer, or one the deployment does not allow
 * turns it off, and says why so the caller can log it.
 */
export const oidcProviderFor = (
  authConfig: Pick<AuthConfig, "oidcEnabled" | "oidc">,
  allowedIssuers: readonly string[] | null,
): OidcResolution => {
  if (!authConfig.oidcEnabled) return { status: "off" };
  const { oidc } = authConfig;
  if (!isOidcConfigured(oidc)) {
    return { status: "invalid", reason: "the issuer, client ID and client secret must all be set" };
  }

  const problem = oidcIssuerProblem(oidc.issuer, allowedIssuers);
  if (problem) return { status: "invalid", reason: problem };

  const requested = oidc.scopes.split(/[\s,]+/).filter((scope) => scope.length > 0);
  return {
    status: "on",
    provider: {
      issuer: normaliseOidcIssuer(oidc.issuer),
      clientId: oidc.clientId,
      clientSecret: oidc.clientSecret,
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
