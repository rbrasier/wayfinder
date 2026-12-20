export interface OidcForm {
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  displayName: string;
}

export const EMPTY_OIDC_FORM: OidcForm = {
  issuer: "",
  clientId: "",
  clientSecret: "",
  scopes: "",
  displayName: "",
};

interface StoredOidc {
  issuer: string;
  clientId: string;
  // Redacted by the server: whether a secret is stored, never the secret.
  clientSecret: "set" | "unset";
  scopes: string;
  displayName: string;
}

export const oidcFormFromConfig = (stored: StoredOidc): OidcForm => ({
  issuer: stored.issuer,
  clientId: stored.clientId,
  clientSecret: "",
  scopes: stored.scopes,
  displayName: stored.displayName,
});

export const oidcInputFromForm = (form: OidcForm) => ({
  issuer: form.issuer.trim(),
  clientId: form.clientId.trim(),
  clientSecret: form.clientSecret.length > 0 ? form.clientSecret : null,
  scopes: form.scopes.trim(),
  displayName: form.displayName.trim(),
});

// Mirrors the server's check so the lockout message comes without a round trip;
// the server still decides, including whether the issuer is allowed.
export const isOidcFormComplete = (form: OidcForm, secretStored: boolean): boolean =>
  form.issuer.trim().length > 0 &&
  form.clientId.trim().length > 0 &&
  (form.clientSecret.length > 0 || secretStored);
