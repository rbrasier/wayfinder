import { SignJWT } from "jose";
import { API_CONTRACT } from "./api-contract";
import {
  UI_BACKEND_SECRET_MIN_LENGTH,
  UI_CALLER_ALGORITHM,
  UI_CALLER_AUDIENCE,
  UI_CALLER_HEADER,
  UI_CALLER_ISSUER,
  UI_CALLER_LIFETIME_SECONDS,
  type UiCallerClaims,
} from "./ui-backend-link";

export type UiCallerSigner = (method: string, path: string) => Promise<Record<string, string>>;

// Says "a Wayfinder UI is calling" and nothing about the user, whose own session
// the backend still checks (ADR-071 §4).
export const createUiCallerSigner = (secret: string): UiCallerSigner => {
  if (secret.length < UI_BACKEND_SECRET_MIN_LENGTH) {
    throw new Error(`UI_BACKEND_SECRET must be at least ${UI_BACKEND_SECRET_MIN_LENGTH} characters.`);
  }
  const key = new TextEncoder().encode(secret);

  return async (method, path) => {
    const claims: UiCallerClaims = { method, path, contract: API_CONTRACT };
    const token = await new SignJWT({ ...claims })
      .setProtectedHeader({ alg: UI_CALLER_ALGORITHM })
      .setIssuer(UI_CALLER_ISSUER)
      .setAudience(UI_CALLER_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${UI_CALLER_LIFETIME_SECONDS}s`)
      .sign(key);
    return { [UI_CALLER_HEADER]: token };
  };
};
