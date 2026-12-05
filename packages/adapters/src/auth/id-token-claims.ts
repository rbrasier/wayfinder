// Readers for id-token claims, shared by the Entra and OIDC sign-in paths.

export const decodeClaims = (idToken: string): Record<string, unknown> | null => {
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  try {
    const decoded = Buffer.from(payload, "base64url").toString("utf8");
    const claims: unknown = JSON.parse(decoded);
    if (!claims || typeof claims !== "object") return null;
    return claims as Record<string, unknown>;
  } catch {
    return null;
  }
};

export const asString = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

// Tenants have been observed emitting xms_edov as a boolean, as a string and as
// a number, so read all three rather than trusting one spelling.
export const asBoolean = (value: unknown): boolean | null => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalised = value.trim().toLowerCase();
    if (normalised === "true" || normalised === "1") return true;
    if (normalised === "false" || normalised === "0") return false;
  }
  return null;
};
