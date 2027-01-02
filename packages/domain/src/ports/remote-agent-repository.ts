import type { NewRemoteAgent, RemoteAgent, RemoteAgentStatus, RemoteAgentUpdate } from "../entities/remote-agent";
import type { Result } from "../result";

export interface IRemoteAgentRepository {
  create(agent: NewRemoteAgent): Promise<Result<RemoteAgent>>;
  update(id: string, patch: RemoteAgentUpdate): Promise<Result<RemoteAgent>>;
  findById(id: string): Promise<Result<RemoteAgent | null>>;
  list(input?: { readonly includeDisabled?: boolean }): Promise<Result<RemoteAgent[]>>;
  setStatus(id: string, status: RemoteAgentStatus): Promise<Result<RemoteAgent>>;
  // CONFLICT while an open task names the agent.
  delete(id: string): Promise<Result<void>>;
}
