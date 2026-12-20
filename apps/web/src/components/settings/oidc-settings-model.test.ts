import { describe, expect, it } from "vitest";
import {
  EMPTY_OIDC_FORM,
  isOidcFormComplete,
  oidcFormFromConfig,
  oidcInputFromForm,
} from "./oidc-settings-model";

const stored = {
  issuer: "https://login.example.com",
  clientId: "client",
  clientSecret: "set" as const,
  scopes: "groups",
  displayName: "Okta",
};

describe("oidcFormFromConfig", () => {
  // The secret is write-only: the form starts blank and blank means "keep it".
  it("fills every field but the secret", () => {
    expect(oidcFormFromConfig(stored)).toEqual({
      issuer: "https://login.example.com",
      clientId: "client",
      clientSecret: "",
      scopes: "groups",
      displayName: "Okta",
    });
  });
});

describe("oidcInputFromForm", () => {
  it("trims the fields and sends a blank secret as null so the stored one is kept", () => {
    expect(
      oidcInputFromForm({ ...EMPTY_OIDC_FORM, issuer: " https://login.example.com ", clientId: " client " }),
    ).toEqual({
      issuer: "https://login.example.com",
      clientId: "client",
      clientSecret: null,
      scopes: "",
      displayName: "",
    });
  });

  it("sends a typed secret as is", () => {
    expect(oidcInputFromForm({ ...EMPTY_OIDC_FORM, clientSecret: " s3cret " }).clientSecret).toBe(" s3cret ");
  });
});

describe("isOidcFormComplete", () => {
  const form = { ...EMPTY_OIDC_FORM, issuer: "https://login.example.com", clientId: "client" };

  it("is complete with a stored secret and the field left blank", () => {
    expect(isOidcFormComplete(form, true)).toBe(true);
  });

  it("is complete with a newly typed secret", () => {
    expect(isOidcFormComplete({ ...form, clientSecret: "secret" }, false)).toBe(true);
  });

  it("is incomplete with no secret stored or typed, or a blank issuer or client id", () => {
    expect(isOidcFormComplete(form, false)).toBe(false);
    expect(isOidcFormComplete({ ...form, issuer: " " }, true)).toBe(false);
    expect(isOidcFormComplete({ ...form, clientId: "" }, true)).toBe(false);
  });
});
