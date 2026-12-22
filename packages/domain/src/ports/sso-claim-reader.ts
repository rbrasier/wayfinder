import type { Result } from "../result";

// Reads a claim from the identity token of a user's most recent single sign-on.
// Null when the user has never signed in through a provider, or the token does
// not carry the claim as text.
export interface ISsoClaimReader {
  readClaim(userId: string, claimName: string): Promise<Result<string | null>>;
}
