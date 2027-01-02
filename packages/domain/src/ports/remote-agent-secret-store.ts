import type { ConnectionSecrets, ConnectionSecretsPatch } from "../entities/connection-sign-in";
import type { Result } from "../result";

// Encrypted, write-only sign-in per agent. `get` exists for the A2A client alone.
export interface IRemoteAgentSecretStore {
  get(agentId: string): Promise<Result<ConnectionSecrets>>;
  set(agentId: string, patch: ConnectionSecretsPatch): Promise<Result<void>>;
}
