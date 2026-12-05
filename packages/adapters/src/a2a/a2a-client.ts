import {
  DEFAULT_A2A_DEADLINE_SECONDS,
  domainError,
  err,
  isA2aConfigured,
  ok,
  type A2aConfig,
  type A2aTaskHandle,
  type A2aTaskOutcome,
  type AgentSummary,
  type IA2aTaskClient,
  type IAgentDirectory,
  type INodeExecutor,
  type NodeExecutionInput,
  type NodeExecutionOutput,
  type Result,
} from "@wayfinder/domain";
import {
  methodNames,
  parseAgentCard,
  sendMessageParams,
  sendOutcomeOf,
  taskOf,
  taskOutcomeOf,
  type A2aInterface,
  type A2aVersion,
  type ParsedAgentCard,
} from "./a2a-protocol";

type FetchFn = typeof fetch;

const REQUEST_TIMEOUT_MS = 30_000;

const headersFor = (config: A2aConfig, version?: A2aVersion): Record<string, string> => ({
  Accept: "application/json",
  ...(version ? { "Content-Type": "application/json", "A2A-Version": version } : {}),
  ...(config.authToken ? { Authorization: `Bearer ${config.authToken}` } : {}),
});

const sameOrigin = (a: string, b: string): boolean => {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
};

class JsonRpcError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
  ) {
    super(message);
  }
}

// Fetches and reads the Agent Cards this install is configured with. An agent's
// JSON-RPC endpoint must share its card's origin, and no request follows a
// redirect, so the bearer token is only ever sent to the hosts an administrator listed.
export class A2aAgentCards {
  constructor(
    private readonly config: A2aConfig | null,
    private readonly fetchFn: FetchFn = globalThis.fetch,
  ) {}

  isConfigured(): boolean {
    return isA2aConfigured(this.config);
  }

  cardUrls(): string[] {
    return isA2aConfigured(this.config) ? this.config.agentCardUrls : [];
  }

  isListed(cardUrl: string): boolean {
    return this.cardUrls().includes(cardUrl);
  }

  // Whether an endpoint is on the origin of a listed card (and so may carry the token).
  allowsEndpoint(endpoint: string): boolean {
    return this.cardUrls().some((url) => sameOrigin(url, endpoint));
  }

  async read(cardUrl: string): Promise<Result<ParsedAgentCard & { jsonRpc: A2aInterface }>> {
    if (!isA2aConfigured(this.config) || !this.isListed(cardUrl)) {
      return err(domainError("VALIDATION_FAILED", "That agent is not one this install may call."));
    }
    try {
      const response = await this.fetchFn(cardUrl, {
        headers: headersFor(this.config),
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) return err(domainError("INFRA_FAILURE", `The agent's card returned ${response.status}.`));
      const card = parseAgentCard(await response.json());
      if (!card) return err(domainError("INFRA_FAILURE", "The agent's card could not be read."));
      if (!card.jsonRpc) return err(domainError("VALIDATION_FAILED", "The agent offers no A2A JSON-RPC interface this install speaks."));
      if (!sameOrigin(card.jsonRpc.endpoint, cardUrl)) {
        return err(domainError("VALIDATION_FAILED", "The agent's endpoint is on a different origin from its card."));
      }
      return ok({ ...card, jsonRpc: card.jsonRpc });
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to reach the agent's card.", cause));
    }
  }

  async call(target: A2aInterface, method: string, params: Record<string, unknown>, id: string): Promise<unknown> {
    if (!isA2aConfigured(this.config) || !this.allowsEndpoint(target.endpoint)) {
      throw new JsonRpcError("That endpoint is not one this install may call.", null);
    }
    const response = await this.fetchFn(target.endpoint, {
      method: "POST",
      headers: headersFor(this.config, target.protocolVersion),
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new JsonRpcError(`The agent returned ${response.status}.`, null);
    const body = (await response.json()) as { result?: unknown; error?: { code?: number; message?: string } };
    if (body.error) throw new JsonRpcError(body.error.message ?? "The agent returned an error.", body.error.code ?? null);
    return body.result;
  }
}

// The agents offered to the canvas's agent picker, one per configured card.
// A card that cannot be read is left out rather than failing the list.
export class A2aAgentDirectory implements IAgentDirectory {
  constructor(private readonly cards: A2aAgentCards) {}

  isConfigured(): boolean {
    return this.cards.isConfigured();
  }

  async listAgents(): Promise<Result<AgentSummary[]>> {
    if (!this.cards.isConfigured()) return ok([]);
    const urls = this.cards.cardUrls();
    const read = await Promise.all(urls.map(async (url) => ({ url, card: await this.cards.read(url) })));
    return ok(
      read.flatMap(({ url, card }) =>
        card.error
          ? []
          : [{ id: url, displayName: card.data.name, description: card.data.description, skills: card.data.skills }],
      ),
    );
  }
}

// Hands an auto step to an A2A agent: one message with the instruction and the
// step's inputs, sent without waiting. A task comes back and is polled
// (A2aTaskClient); an agent that answers at once with a message completes the
// step there and then.
export class A2aNodeExecutor implements INodeExecutor {
  constructor(
    private readonly cards: A2aAgentCards,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: NodeExecutionInput): Promise<Result<NodeExecutionOutput>> {
    if (!this.cards.isConfigured()) {
      return err(domainError("INFRA_FAILURE", "Agent steps are not set up on this install (no A2A agents listed)."));
    }
    if (!input.agentId) return err(domainError("VALIDATION_FAILED", "The agent step has no agent selected."));

    const card = await this.cards.read(input.agentId);
    if (card.error) return card;
    const target = card.data.jsonRpc;

    const data = {
      input: input.fields,
      responseFields: (input.responseFields ?? [])
        .filter((field) => field.type !== "section" && field.type !== "group")
        .map((field) => ({
          key: field.key,
          label: field.label,
          type: field.type,
          optional: field.optional,
          ...(field.options?.length ? { options: field.options } : {}),
        })),
    };

    let result: unknown;
    try {
      // The correlation id is the message id, so a repeated send is recognisable to the agent.
      result = await this.cards.call(
        target,
        methodNames(target.protocolVersion).send,
        sendMessageParams(target.protocolVersion, input.correlationId, input.instruction, data),
        input.correlationId,
      );
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Failed to reach the agent.";
      return err(domainError("INFRA_FAILURE", message, cause));
    }

    const sent = sendOutcomeOf(result);
    if (!sent) return err(domainError("INFRA_FAILURE", "The agent's answer was neither a task nor a message."));
    if (sent.kind === "message") return ok(outputOf(sent.outcome));

    const deadlineSeconds = input.deadlineSeconds && input.deadlineSeconds > 0 ? input.deadlineSeconds : DEFAULT_A2A_DEADLINE_SECONDS;
    const a2aTask: A2aTaskHandle = {
      endpoint: target.endpoint,
      protocolVersion: target.protocolVersion,
      taskId: sent.taskId,
      deadlineAt: new Date(this.now().getTime() + deadlineSeconds * 1000).toISOString(),
    };
    // Even a task that is already finished is left to the poll, so every
    // task-based result reaches the step the same way.
    return ok({ status: "pending", data: {}, a2aTask });
  }
}

const outputOf = (outcome: A2aTaskOutcome): NodeExecutionOutput =>
  outcome.status === "running"
    ? { status: "pending", data: {} }
    : { status: outcome.status, data: outcome.data, ...(outcome.message ? { message: outcome.message } : {}) };

// Asks after a step's task. The endpoint stored on the step must still belong
// to a listed agent's origin, so a stored handle cannot send the token elsewhere.
export class A2aTaskClient implements IA2aTaskClient {
  constructor(private readonly cards: A2aAgentCards) {}

  private allowed(handle: A2aTaskHandle): boolean {
    return this.cards.allowsEndpoint(handle.endpoint);
  }

  async getTask(handle: A2aTaskHandle): Promise<Result<A2aTaskOutcome>> {
    if (!this.allowed(handle)) {
      return ok({ status: "failed", data: {}, message: "the agent is no longer one this install may call" });
    }
    const version: A2aVersion = handle.protocolVersion === "1.0" ? "1.0" : "0.3";
    try {
      const result = await this.cards.call(
        { endpoint: handle.endpoint, protocolVersion: version },
        methodNames(version).get,
        { id: handle.taskId },
        handle.taskId,
      );
      const task = taskOf(result);
      if (!task) return err(domainError("INFRA_FAILURE", "The agent's task could not be read."));
      return ok(taskOutcomeOf(task));
    } catch (cause) {
      // The agent no longer knows the task (-32001 TaskNotFoundError): it will never finish.
      if (cause instanceof JsonRpcError && cause.code === -32001) {
        return ok({ status: "failed", data: {}, message: "the agent no longer has this task" });
      }
      return err(domainError("INFRA_FAILURE", "Failed to reach the agent.", cause));
    }
  }

  async cancelTask(handle: A2aTaskHandle): Promise<void> {
    if (!this.allowed(handle)) return;
    const version: A2aVersion = handle.protocolVersion === "1.0" ? "1.0" : "0.3";
    await this.cards
      .call({ endpoint: handle.endpoint, protocolVersion: version }, methodNames(version).cancel, { id: handle.taskId }, handle.taskId)
      .catch(() => undefined);
  }
}
