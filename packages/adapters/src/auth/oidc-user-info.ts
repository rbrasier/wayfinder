import type { GenericOAuthUserInfo } from "better-auth/plugins/generic-oauth";
import { normaliseEmail } from "@wayfinder/domain";
import { asBoolean, asString, decodeClaims } from "./id-token-claims";

/**
 * Resolves an OIDC sign-in's identity from its id token, or null to refuse it.
 *
 * Better Auth calls this only after it has verified the token's signature,
 * audience and nonce against the discovery document's JWKS and issuer. Two
 * checks it does not make are made here:
 *
 * - `iss` must be the configured OIDC_ISSUER. Better Auth trusts whatever
 *   issuer the discovery document names; OIDC Discovery §4.3 requires the two
 *   to match.
 * - `emailVerified` is true only for an explicit `email_verified` true. Better
 *   Auth links to an existing account on a truthy value, and a string "false"
 *   is truthy. An unverified address must never link: it is how a provider
 *   account with someone else's address would take over their Wayfinder one.
 *
 * The email must be in the id token. Providers that put it only in the userinfo
 * response are not supported.
 */
export const oidcUserInfoFromIdToken = (
  tokens: { idToken?: string | undefined },
  expectedIssuer: string,
): GenericOAuthUserInfo | null => {
  if (!tokens.idToken) return null;

  const claims = decodeClaims(tokens.idToken);
  if (!claims) return null;
  if (claims.iss !== expectedIssuer) return null;

  const subject = asString(claims.sub);
  const email = asString(claims.email);
  if (!subject || !email) return null;

  const normalisedEmail = normaliseEmail(email);
  return {
    ...claims,
    id: subject,
    sub: subject,
    email: normalisedEmail,
    emailVerified: asBoolean(claims.email_verified) === true,
    name: asString(claims.name) ?? normalisedEmail,
    image: asString(claims.picture) ?? undefined,
  };
};
