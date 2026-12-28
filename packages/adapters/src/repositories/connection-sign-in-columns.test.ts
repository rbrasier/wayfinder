import { describe, expect, it } from "vitest";
import { SettingsEncryptionService } from "../config/settings-encryption";
import { decodeConnectionSecrets, encodeConnectionSecretsPatch } from "./connection-sign-in-columns";

const encryption = new SettingsEncryptionService(Buffer.alloc(32, 3));

describe("encodeConnectionSecretsPatch", () => {
  it("encrypts the token and headers into enc:v1 envelopes", () => {
    const columns = encodeConnectionSecretsPatch({ bearerToken: "token-1", headers: { "X-Key": "v" } }, encryption);

    expect(columns.credential_ciphertext?.startsWith("enc:v1:")).toBe(true);
    expect(columns.custom_headers_ciphertext?.startsWith("enc:v1:")).toBe(true);
    expect(JSON.stringify(columns)).not.toContain("token-1");
  });

  it("leaves an omitted secret out of the update and writes null to clear one", () => {
    expect(encodeConnectionSecretsPatch({ bearerToken: null }, encryption)).toEqual({ credential_ciphertext: null });
    expect(encodeConnectionSecretsPatch({ headers: {} }, encryption)).toEqual({ custom_headers_ciphertext: null });
    expect(encodeConnectionSecretsPatch({}, encryption)).toEqual({});
  });
});

describe("decodeConnectionSecrets", () => {
  it("round-trips what was encoded", () => {
    const columns = encodeConnectionSecretsPatch({ bearerToken: "token-1", headers: { "X-Key": "v" } }, encryption);

    expect(
      decodeConnectionSecrets(
        {
          credential_ciphertext: columns.credential_ciphertext ?? null,
          custom_headers_ciphertext: columns.custom_headers_ciphertext ?? null,
          oauth_client_secret_ciphertext: null,
        },
        encryption,
      ),
    ).toEqual({ bearerToken: "token-1", headers: { "X-Key": "v" }, oauthClientSecret: null });
  });

  it("reads absent columns as no secrets", () => {
    expect(
      decodeConnectionSecrets(
        { credential_ciphertext: null, custom_headers_ciphertext: null, oauth_client_secret_ciphertext: null },
        encryption,
      ),
    ).toEqual({ bearerToken: null, headers: {}, oauthClientSecret: null });
  });
});

describe("OAuth client secret", () => {
  it("encrypts it on its own column, clears it on null, and decodes it back", () => {
    const columns = encodeConnectionSecretsPatch({ oauthClientSecret: "client-secret" }, encryption);

    expect(Object.keys(columns)).toEqual(["oauth_client_secret_ciphertext"]);
    expect(columns.oauth_client_secret_ciphertext?.startsWith("enc:v1:")).toBe(true);
    expect(encodeConnectionSecretsPatch({ oauthClientSecret: null }, encryption)).toEqual({
      oauth_client_secret_ciphertext: null,
    });
    expect(
      decodeConnectionSecrets(
        {
          credential_ciphertext: null,
          custom_headers_ciphertext: null,
          oauth_client_secret_ciphertext: columns.oauth_client_secret_ciphertext ?? null,
        },
        encryption,
      ).oauthClientSecret,
    ).toBe("client-secret");
  });
});
