import { domainError } from "../errors/domain-error";
import { err, ok, type Result } from "../result";

// How Wayfinder signs in to a system an admin registers — an MCP server or an A2A
// agent. Both store the same write-only secrets and follow the same rules.

// How the client ID and secret reach the token endpoint (RFC 6749 §2.3.1): an
// HTTP Basic header, which every server must support, or the form body, which
// some providers default to.
export type OAuthClientAuthMethod = "client_secret_basic" | "client_secret_post";

export const OAUTH_CLIENT_AUTH_METHODS: readonly OAuthClientAuthMethod[] = [
  "client_secret_basic",
  "client_secret_post",
];

// OAuth 2.0 client-credentials settings: Wayfinder signs in as a service account
// and fetches its own short-lived access tokens. Everything but the client secret.
export interface OAuthClientSettings {
  readonly tokenUrl: string;
  readonly clientId: string;
  readonly scope: string | null;
  // Provider-specific: Auth0 reads it as `audience`, RFC 8707 servers as `resource`.
  readonly audience: string | null;
  readonly clientAuthMethod: OAuthClientAuthMethod;
}

// What an admin submits. A blank or absent secret keeps the stored one.
export interface OAuthClientInput {
  readonly tokenUrl: string;
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly scope?: string | null;
  readonly audience?: string | null;
  readonly clientAuthMethod?: OAuthClientAuthMethod;
}

// Settings to store, with a new client secret only when one was given.
export interface OAuthClientWrite {
  readonly settings: OAuthClientSettings;
  readonly clientSecret?: string;
}

// The secrets a connection sends. Never returned by a repository read or a
// router — only the secret store's `get` produces one, for the MCP client.
export interface ConnectionSecrets {
  readonly bearerToken: string | null;
  readonly headers: Record<string, string>;
  readonly oauthClientSecret: string | null;
}

// `undefined` leaves a secret unchanged; `null` clears it.
export interface ConnectionSecretsPatch {
  readonly bearerToken?: string | null;
  readonly headers?: Record<string, string> | null;
  readonly oauthClientSecret?: string | null;
}

const HTTP_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const LINE_BREAK = /[\r\n]/;

// Validates and trims custom header names. `Authorization` is allowed as a custom
// header only when the server signs in with neither a bearer token nor OAuth —
// otherwise two values would compete for the same header and which one is sent
// would depend on merge order. `reservedNames` are the headers the protocol
// sets itself, in lower case.
export const validateCustomHeaders = (
  headers: Record<string, string>,
  authorizationTaken: boolean,
  reservedNames: readonly string[],
): Result<Record<string, string>> => {
  const validated: Record<string, string> = {};
  for (const [rawName, value] of Object.entries(headers)) {
    const name = rawName.trim();
    const lowerName = name.toLowerCase();
    if (!HTTP_TOKEN.test(name)) {
      return err(domainError("VALIDATION_FAILED", `"${rawName}" is not a valid header name.`));
    }
    if (reservedNames.includes(lowerName)) {
      return err(domainError("VALIDATION_FAILED", `${name} is set by the connection and cannot be overridden.`));
    }
    if (lowerName === "authorization" && authorizationTaken) {
      return err(
        domainError(
          "VALIDATION_FAILED",
          "Remove the bearer token or OAuth sign-in before setting an Authorization header.",
        ),
      );
    }
    if (LINE_BREAK.test(value)) {
      return err(domainError("VALIDATION_FAILED", `The value for ${name} cannot contain a line break.`));
    }
    validated[name] = value;
  }
  return ok(validated);
};

export const isHttpUrl = (value: string): boolean => {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

const blankToNull = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
};

// `hasStoredSecret` is whether the server already signs in with OAuth — only
// then may the secret field be left blank to keep the one already stored.
export const validateOAuthClientSettings = (
  input: OAuthClientInput,
  hasStoredSecret: boolean,
): Result<OAuthClientWrite> => {
  const tokenUrl = input.tokenUrl.trim();
  const clientId = input.clientId.trim();
  const clientSecret = blankToNull(input.clientSecret);
  const clientAuthMethod = input.clientAuthMethod ?? "client_secret_basic";
  if (!isHttpUrl(tokenUrl)) {
    return err(domainError("VALIDATION_FAILED", "Token URL must be a valid http(s) URL."));
  }
  if (clientId.length === 0) {
    return err(domainError("VALIDATION_FAILED", "Client ID is required."));
  }
  if (!clientSecret && !hasStoredSecret) {
    return err(domainError("VALIDATION_FAILED", "Client secret is required."));
  }
  if (!OAUTH_CLIENT_AUTH_METHODS.includes(clientAuthMethod)) {
    return err(domainError("VALIDATION_FAILED", "Unknown client authentication method."));
  }
  const settings: OAuthClientSettings = {
    tokenUrl,
    clientId,
    scope: blankToNull(input.scope),
    audience: blankToNull(input.audience),
    clientAuthMethod,
  };
  return ok(clientSecret ? { settings, clientSecret } : { settings });
};
