import {
  domainError,
  err,
  ok,
  validateCustomHeaders,
  validateOAuthClientSettings,
  type ConnectionSecretsPatch,
  type OAuthClientInput,
  type OAuthClientSettings,
  type Result,
} from "@wayfinder/domain";

// Secrets travel on the request as write-only inputs: `undefined` leaves them
// unchanged, `null` (or a blank token) clears them. OAuth settings travel with
// their client secret; a blank secret keeps the stored one.
export interface SignInInput {
  bearerToken?: string | null;
  customHeaders?: Record<string, string> | null;
  oauth?: OAuthClientInput | null;
}

export interface CurrentSignIn {
  hasCredential: boolean;
  hasOAuth: boolean;
}

export interface SignInPatch {
  secrets: ConnectionSecretsPatch;
  // Undefined leaves the stored OAuth settings as they are; null removes them.
  oauth: OAuthClientSettings | null | undefined;
}

interface SignInChoice {
  bearerToken: string | null | undefined;
  oauth: OAuthClientSettings | null | undefined;
  oauthClientSecret: string | null | undefined;
}

const normaliseToken = (token: string | null | undefined): string | null | undefined => {
  if (token === undefined) return undefined;
  const trimmed = token?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
};

// A connection signs in exactly one way (issue #361). Switching to OAuth clears the
// bearer token; setting a token, or removing OAuth, clears OAuth and its secret.
const resolveSignIn = (
  input: SignInInput,
  current: CurrentSignIn,
): Result<SignInChoice> => {
  const bearerToken = normaliseToken(input.bearerToken);
  if (input.oauth && typeof bearerToken === "string") {
    return err(domainError("VALIDATION_FAILED", "Use either a bearer token or OAuth client credentials, not both."));
  }
  if (input.oauth) {
    const validated = validateOAuthClientSettings(input.oauth, current.hasOAuth);
    if (validated.error) return err(validated.error);
    return ok({ bearerToken: null, oauth: validated.data.settings, oauthClientSecret: validated.data.clientSecret });
  }
  const dropsOAuth = input.oauth === null || (typeof bearerToken === "string" && current.hasOAuth);
  return ok(
    dropsOAuth
      ? { bearerToken, oauth: null, oauthClientSecret: null }
      : { bearerToken, oauth: undefined, oauthClientSecret: undefined },
  );
};

// Validates the secrets as they will stand after the write — an Authorization
// header is refused only while a bearer token or OAuth will also be set.
export const buildSignInPatch = (
  input: SignInInput,
  current: CurrentSignIn,
  reservedHeaderNames: readonly string[],
): Result<SignInPatch> => {
  const signIn = resolveSignIn(input, current);
  if (signIn.error) return err(signIn.error);
  const { bearerToken, oauth, oauthClientSecret } = signIn.data;
  const willHaveToken = bearerToken === undefined ? current.hasCredential : bearerToken !== null;
  const willUseOAuth = oauth === undefined ? current.hasOAuth : oauth !== null;
  const secrets = { bearerToken, oauthClientSecret, headers: input.customHeaders };
  if (!input.customHeaders) return ok({ secrets, oauth });
  const headers = validateCustomHeaders(input.customHeaders, willHaveToken || willUseOAuth, reservedHeaderNames);
  if (headers.error) return err(headers.error);
  return ok({ secrets: { ...secrets, headers: headers.data }, oauth });
};

export const hasSecretChanges = (patch: ConnectionSecretsPatch): boolean =>
  patch.bearerToken !== undefined || patch.headers !== undefined || patch.oauthClientSecret !== undefined;
