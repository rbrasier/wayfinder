import {
  domainError,
  err,
  ok,
  type ConnectionSecrets,
  type ConnectionSecretsPatch,
  type IRemoteAgentSecretStore,
  type Result,
} from "@wayfinder/domain";
import { eq } from "drizzle-orm";
import type { SettingsEncryptionService } from "../config/settings-encryption";
import type { Database } from "../db/client";
import { admin_agents } from "../db/schema/admin";
import { decodeConnectionSecrets, encodeConnectionSecretsPatch } from "./connection-sign-in-columns";

// Encrypted, write-only agent sign-in. `get` is for the A2A client alone.
export class DrizzleRemoteAgentSecretStore implements IRemoteAgentSecretStore {
  constructor(
    private readonly db: Database,
    private readonly encryption: SettingsEncryptionService,
  ) {}

  async get(agentId: string): Promise<Result<ConnectionSecrets>> {
    try {
      const [row] = await this.db
        .select({
          credential_ciphertext: admin_agents.credential_ciphertext,
          custom_headers_ciphertext: admin_agents.custom_headers_ciphertext,
          oauth_client_secret_ciphertext: admin_agents.oauth_client_secret_ciphertext,
        })
        .from(admin_agents)
        .where(eq(admin_agents.id, agentId))
        .limit(1);
      if (!row) return err(domainError("NOT_FOUND", "Agent not found."));
      return ok(decodeConnectionSecrets(row, this.encryption));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to read the agent's credentials.", cause));
    }
  }

  async set(agentId: string, patch: ConnectionSecretsPatch): Promise<Result<void>> {
    const columns = encodeConnectionSecretsPatch(patch, this.encryption);
    if (Object.keys(columns).length === 0) return ok(undefined);
    try {
      const [row] = await this.db
        .update(admin_agents)
        .set({ ...columns, updated_at: new Date() })
        .where(eq(admin_agents.id, agentId))
        .returning({ id: admin_agents.id });
      if (!row) return err(domainError("NOT_FOUND", "Agent not found."));
      return ok(undefined);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to save the agent's credentials.", cause));
    }
  }
}
