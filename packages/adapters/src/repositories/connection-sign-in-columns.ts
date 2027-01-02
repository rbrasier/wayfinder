import type {
  ConnectionSecrets,
  ConnectionSecretsPatch,
  OAuthClientAuthMethod,
  OAuthClientSettings,
} from "@wayfinder/domain";
import type { SettingsEncryptionService } from "../config/settings-encryption";

// The sign-in columns `admin_mcp_servers` and `admin_agents` share.

export interface OAuthColumns {
  oauth_token_url: string | null;
  oauth_client_id: string | null;
  oauth_scope: string | null;
  oauth_audience: string | null;
  oauth_client_auth_method: OAuthClientAuthMethod | null;
}

// Header names only — values never leave the secret store (ADR-062 §8). A
// ciphertext that will not decrypt (rotated key, tampered row) lists as no
// headers rather than failing every read of the list.
export const readHeaderNames = (ciphertext: string | null, encryption: SettingsEncryptionService): string[] => {
  if (!ciphertext) return [];
  try {
    const parsed: unknown = JSON.parse(encryption.decrypt(ciphertext));
    return typeof parsed === "object" && parsed !== null ? Object.keys(parsed) : [];
  } catch {
    return [];
  }
};

export const oauthOf = (row: OAuthColumns): OAuthClientSettings | null => {
  if (!row.oauth_token_url || !row.oauth_client_id) return null;
  return {
    tokenUrl: row.oauth_token_url,
    clientId: row.oauth_client_id,
    scope: row.oauth_scope,
    audience: row.oauth_audience,
    clientAuthMethod: row.oauth_client_auth_method ?? "client_secret_basic",
  };
};


// The settings only — the client secret is written by the secret store.
export const oauthColumns = (oauth: OAuthClientSettings | null | undefined): Partial<OAuthColumns> => {
  if (oauth === undefined) return {};
  return {
    oauth_token_url: oauth?.tokenUrl ?? null,
    oauth_client_id: oauth?.clientId ?? null,
    oauth_scope: oauth?.scope ?? null,
    oauth_audience: oauth?.audience ?? null,
    oauth_client_auth_method: oauth?.clientAuthMethod ?? null,
  };
};

export interface SecretColumns {
  credential_ciphertext: string | null;
  custom_headers_ciphertext: string | null;
  oauth_client_secret_ciphertext: string | null;
}

// Only the columns the patch names are written; an empty header map clears the
// column rather than storing an encrypted `{}`.
export const encodeConnectionSecretsPatch = (
  patch: ConnectionSecretsPatch,
  encryption: SettingsEncryptionService,
): Partial<SecretColumns> => {
  const columns: Partial<SecretColumns> = {};
  if (patch.bearerToken !== undefined) {
    columns.credential_ciphertext = patch.bearerToken === null ? null : encryption.encrypt(patch.bearerToken);
  }
  if (patch.oauthClientSecret !== undefined) {
    columns.oauth_client_secret_ciphertext =
      patch.oauthClientSecret === null ? null : encryption.encrypt(patch.oauthClientSecret);
  }
  if (patch.headers !== undefined) {
    const hasHeaders = patch.headers !== null && Object.keys(patch.headers).length > 0;
    columns.custom_headers_ciphertext = hasHeaders ? encryption.encrypt(JSON.stringify(patch.headers)) : null;
  }
  return columns;
};

export const decodeConnectionSecrets = (
  columns: SecretColumns,
  encryption: SettingsEncryptionService,
): ConnectionSecrets => ({
  bearerToken: columns.credential_ciphertext ? encryption.decrypt(columns.credential_ciphertext) : null,
  headers: columns.custom_headers_ciphertext
    ? (JSON.parse(encryption.decrypt(columns.custom_headers_ciphertext)) as Record<string, string>)
    : {},
  oauthClientSecret: columns.oauth_client_secret_ciphertext
    ? encryption.decrypt(columns.oauth_client_secret_ciphertext)
    : null,
});
