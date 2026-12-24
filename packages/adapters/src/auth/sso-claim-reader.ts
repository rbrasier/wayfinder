import { domainError, err, ok, type ISsoClaimReader, type Result } from "@wayfinder/domain";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Database } from "../db/client";
import { core_accounts } from "../db/schema/core";
import { ENTRA_PROVIDER_ID } from "./entra-precedence";
import { asString, decodeClaims } from "./id-token-claims";
import { OIDC_PROVIDER_ID } from "./oidc-provider";

/**
 * Reads claims from the id token Better Auth stored at the last sign-in, which
 * it refreshes each time. The token is trusted because it was validated, or
 * fetched directly from the provider, before it was stored.
 */
export class DrizzleSsoClaimReader implements ISsoClaimReader {
  constructor(private readonly db: Database) {}

  async readClaim(userId: string, claimName: string): Promise<Result<string | null>> {
    try {
      const [account] = await this.db
        .select({ idToken: core_accounts.id_token })
        .from(core_accounts)
        .where(
          and(
            eq(core_accounts.user_id, userId),
            inArray(core_accounts.provider_id, [ENTRA_PROVIDER_ID, OIDC_PROVIDER_ID]),
            isNotNull(core_accounts.id_token),
          ),
        )
        .orderBy(desc(core_accounts.updated_at))
        .limit(1);
      if (!account?.idToken) return ok(null);
      return ok(asString(decodeClaims(account.idToken)?.[claimName]));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to read the sign-in claim.", cause));
    }
  }
}
