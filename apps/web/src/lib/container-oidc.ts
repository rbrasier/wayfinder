import { oidcProviderFor, type OidcProviderOptions } from "@wayfinder/adapters";

export interface OidcSignIn {
  readonly enabled: boolean;
  readonly displayName: string;
  readonly provider: OidcProviderOptions | null;
}

/**
 * OpenID Connect browser sign-in (any provider with a discovery document), from
 * the environment. Off unless fully and safely configured; a configuration that
 * was attempted but is unusable is logged once at boot rather than ignored.
 */
export const resolveOidcSignIn = (
  env: {
    OIDC_ISSUER?: string | undefined;
    OIDC_CLIENT_ID?: string | undefined;
    OIDC_CLIENT_SECRET?: string | undefined;
    OIDC_SCOPES?: string | undefined;
    OIDC_DISPLAY_NAME?: string | undefined;
  },
  logger: { warn: (message: string) => void },
): OidcSignIn => {
  const displayName = env.OIDC_DISPLAY_NAME ?? "SSO";
  const resolution = oidcProviderFor({
    issuer: env.OIDC_ISSUER,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    scopes: env.OIDC_SCOPES,
  });

  if (resolution.status === "invalid") {
    logger.warn(`OIDC sign-in is off: ${resolution.reason}.`);
  }
  if (resolution.status !== "on") return { enabled: false, displayName, provider: null };
  return { enabled: true, displayName, provider: resolution.provider };
};
