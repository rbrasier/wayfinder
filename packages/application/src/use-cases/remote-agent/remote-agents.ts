import {
  domainError,
  err,
  isHttpUrl,
  isValidAgentRequestTimeout,
  MAX_AGENT_REQUEST_TIMEOUT_MS,
  MIN_AGENT_REQUEST_TIMEOUT_MS,
  ok,
  RESERVED_AGENT_HEADER_NAMES,
  type AgentClassification,
  type DomainError,
  type IRemoteAgentClient,
  type IRemoteAgentRepository,
  type IRemoteAgentSecretStore,
  type RemoteAgent,
  type RemoteAgentStatus,
  type RemoteAgentSummary,
  type Result,
} from "@wayfinder/domain";
import { buildSignInPatch, hasSecretChanges, type SignInInput } from "../../services/connection-sign-in";

// The admin register of agents an AI task may be given to (ADR-071 §2).

interface RemoteAgentDetails {
  label?: string;
  cardUrl?: string;
  description?: string | null;
  classification?: AgentClassification;
  requestTimeoutMs?: number;
}

const detailsProblem = (details: RemoteAgentDetails): DomainError | null => {
  if (details.label !== undefined && details.label.trim().length === 0) {
    return domainError("VALIDATION_FAILED", "Agent name is required.");
  }
  if (details.cardUrl !== undefined && !isHttpUrl(details.cardUrl.trim())) {
    return domainError("VALIDATION_FAILED", "The Agent Card address must be a valid http(s) URL.");
  }
  if (details.requestTimeoutMs !== undefined && !isValidAgentRequestTimeout(details.requestTimeoutMs)) {
    return domainError(
      "VALIDATION_FAILED",
      `The request timeout must be between ${MIN_AGENT_REQUEST_TIMEOUT_MS / 1000} and ${MAX_AGENT_REQUEST_TIMEOUT_MS / 1000} seconds.`,
    );
  }
  return null;
};

const trimmedOrNull = (value: string | null | undefined): string | null | undefined =>
  value === undefined ? undefined : value?.trim() || null;

const findAgent = async (agents: IRemoteAgentRepository, id: string): Promise<Result<RemoteAgent>> => {
  const found = await agents.findById(id);
  if (found.error) return found;
  return found.data ? ok(found.data) : err(domainError("NOT_FOUND", "Agent not found."));
};

export class RegisterRemoteAgent {
  constructor(
    private readonly agents: IRemoteAgentRepository,
    private readonly secrets: IRemoteAgentSecretStore,
  ) {}

  async execute(
    input: RemoteAgentDetails & { label: string; cardUrl: string; createdByUserId?: string | null } & SignInInput,
  ): Promise<Result<RemoteAgent>> {
    const problem = detailsProblem(input);
    if (problem) return err(problem);
    const signIn = buildSignInPatch(input, { hasCredential: false, hasOAuth: false }, RESERVED_AGENT_HEADER_NAMES);
    if (signIn.error) return signIn;

    const created = await this.agents.create({
      label: input.label.trim(),
      cardUrl: input.cardUrl.trim(),
      description: trimmedOrNull(input.description),
      classification: input.classification,
      requestTimeoutMs: input.requestTimeoutMs,
      oauth: signIn.data.oauth ?? undefined,
      createdByUserId: input.createdByUserId ?? null,
    });
    if (created.error || !hasSecretChanges(signIn.data.secrets)) return created;
    const stored = await this.secrets.set(created.data.id, signIn.data.secrets);
    return stored.error ? stored : findAgent(this.agents, created.data.id);
  }
}

export class UpdateRemoteAgent {
  constructor(
    private readonly agents: IRemoteAgentRepository,
    private readonly secrets: IRemoteAgentSecretStore,
  ) {}

  async execute(input: RemoteAgentDetails & { id: string } & SignInInput): Promise<Result<RemoteAgent>> {
    const problem = detailsProblem(input);
    if (problem) return err(problem);
    const current = await findAgent(this.agents, input.id);
    if (current.error) return current;
    const signIn = buildSignInPatch(
      input,
      { hasCredential: current.data.hasCredential, hasOAuth: current.data.oauth !== null },
      RESERVED_AGENT_HEADER_NAMES,
    );
    if (signIn.error) return signIn;

    const updated = await this.agents.update(input.id, {
      label: input.label?.trim(),
      cardUrl: input.cardUrl?.trim(),
      description: trimmedOrNull(input.description),
      classification: input.classification,
      requestTimeoutMs: input.requestTimeoutMs,
      oauth: signIn.data.oauth,
    });
    if (updated.error || !hasSecretChanges(signIn.data.secrets)) return updated;
    const stored = await this.secrets.set(input.id, signIn.data.secrets);
    return stored.error ? stored : findAgent(this.agents, input.id);
  }
}

export class ListRemoteAgents {
  constructor(private readonly agents: IRemoteAgentRepository) {}

  async execute(input?: { includeDisabled?: boolean }): Promise<Result<RemoteAgent[]>> {
    return this.agents.list(input);
  }
}

export class SetRemoteAgentStatus {
  constructor(private readonly agents: IRemoteAgentRepository) {}

  async execute(input: { id: string; status: RemoteAgentStatus }): Promise<Result<RemoteAgent>> {
    return this.agents.setStatus(input.id, input.status);
  }
}

export class DeleteRemoteAgent {
  constructor(private readonly agents: IRemoteAgentRepository) {}

  async execute(id: string): Promise<Result<void>> {
    return this.agents.delete(id);
  }
}

// Reads the agent's own description of itself, which proves the address, the
// sign-in and the protocol all work without giving it any work to do.
export class TestRemoteAgent {
  constructor(
    private readonly agents: IRemoteAgentRepository,
    private readonly client: IRemoteAgentClient,
  ) {}

  async execute(id: string): Promise<Result<RemoteAgentSummary>> {
    const agent = await findAgent(this.agents, id);
    if (agent.error) return agent;
    return this.client.describe(agent.data);
  }
}
