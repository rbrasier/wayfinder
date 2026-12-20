// OpenID Connect sign-in through any provider with a discovery document
// (Cognito, Keycloak, Okta, Auth0…). Admin-configured on the auth config row,
// like Entra. The issuer decides whose email claims are believed — sign-in
// links accounts by verified email — so a deployment can pin the acceptable
// issuers from the environment (OIDC_ALLOWED_ISSUERS); null means unrestricted.
export interface OidcSettings {
  issuer: string;
  clientId: string;
  clientSecret: string;
  // Space or comma separated, added to openid, email and profile.
  scopes: string;
  // The sign-in button reads "Sign in with <displayName>".
  displayName: string;
}

export const DEFAULT_OIDC_DISPLAY_NAME = "SSO";
export const OIDC_DISPLAY_NAME_MAX_LENGTH = 40;

export const createDefaultOidcSettings = (): OidcSettings => ({
  issuer: "",
  clientId: "",
  clientSecret: "",
  scopes: "",
  displayName: DEFAULT_OIDC_DISPLAY_NAME,
});

export const isOidcConfigured = (oidc: OidcSettings): boolean =>
  oidc.issuer.length > 0 && oidc.clientId.length > 0 && oidc.clientSecret.length > 0;

export const normaliseOidcIssuer = (issuer: string): string => issuer.trim().replace(/\/+$/, "");

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Why an issuer cannot be trusted, or null when it can. https everywhere, except
 * plain http on a loopback host for the local and CI mock provider: that traffic
 * never leaves the machine.
 */
export const oidcIssuerProblem = (
  issuer: string,
  allowedIssuers: readonly string[] | null,
): string | null => {
  const normalised = normaliseOidcIssuer(issuer);
  let parsed: URL;
  try {
    parsed = new URL(normalised);
  } catch {
    return "The issuer is not a URL";
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp = parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname);
  if (!isHttps && !isLoopbackHttp) return "The issuer must be an https URL";

  if (allowedIssuers === null) return null;
  if (allowedIssuers.some((allowed) => normaliseOidcIssuer(allowed) === normalised)) return null;
  return "The issuer is not one of the allowed issuers set in OIDC_ALLOWED_ISSUERS";
};

export const isOidcUsable = (
  config: { oidcEnabled: boolean; oidc: OidcSettings },
  allowedIssuers: readonly string[] | null,
): boolean =>
  config.oidcEnabled &&
  isOidcConfigured(config.oidc) &&
  oidcIssuerProblem(config.oidc.issuer, allowedIssuers) === null;
