import type { ConnectionSecrets, ConnectionSecretsPatch } from "../entities/connection-sign-in";
import type { Result } from "../result";

// Encrypted, write-only credential and header storage per server (ADR-062 §8).
// `get` exists for the MCP client alone; nothing that answers a person calls it.
export interface IMcpServerSecretStore {
  get(serverId: string): Promise<Result<ConnectionSecrets>>;
  set(serverId: string, patch: ConnectionSecretsPatch): Promise<Result<void>>;
}
