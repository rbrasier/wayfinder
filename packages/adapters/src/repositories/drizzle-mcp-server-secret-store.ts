import {
  domainError,
  err,
  ok,
  type IMcpServerSecretStore,
  type ConnectionSecrets,
  type ConnectionSecretsPatch,
  type Result,
} from "@wayfinder/domain";
import { eq } from "drizzle-orm";
import type { SettingsEncryptionService } from "../config/settings-encryption";
import type { Database } from "../db/client";
import { admin_mcp_servers } from "../db/schema/admin";
import { decodeConnectionSecrets, encodeConnectionSecretsPatch } from "./connection-sign-in-columns";

// Encrypted, write-only MCP credentials (ADR-062 §8). `get` is for the MCP client
// alone — nothing that answers a person reads secrets back.
export class DrizzleMcpServerSecretStore implements IMcpServerSecretStore {
  constructor(
    private readonly db: Database,
    private readonly encryption: SettingsEncryptionService,
  ) {}

  async get(serverId: string): Promise<Result<ConnectionSecrets>> {
    try {
      const [row] = await this.db
        .select({
          credential_ciphertext: admin_mcp_servers.credential_ciphertext,
          custom_headers_ciphertext: admin_mcp_servers.custom_headers_ciphertext,
          oauth_client_secret_ciphertext: admin_mcp_servers.oauth_client_secret_ciphertext,
        })
        .from(admin_mcp_servers)
        .where(eq(admin_mcp_servers.id, serverId))
        .limit(1);
      if (!row) return err(domainError("NOT_FOUND", "MCP server not found."));
      return ok(decodeConnectionSecrets(row, this.encryption));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to read the MCP server's credentials.", cause));
    }
  }

  async set(serverId: string, patch: ConnectionSecretsPatch): Promise<Result<void>> {
    const columns = encodeConnectionSecretsPatch(patch, this.encryption);
    if (Object.keys(columns).length === 0) return ok(undefined);
    try {
      const [row] = await this.db
        .update(admin_mcp_servers)
        .set({ ...columns, updated_at: new Date() })
        .where(eq(admin_mcp_servers.id, serverId))
        .returning({ id: admin_mcp_servers.id });
      if (!row) return err(domainError("NOT_FOUND", "MCP server not found."));
      return ok(undefined);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to save the MCP server's credentials.", cause));
    }
  }
}
