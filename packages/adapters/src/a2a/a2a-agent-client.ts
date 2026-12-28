import { Role, type Part, type SendMessageRequest } from "@a2a-js/sdk";
import {
  ClientFactory,
  DefaultAgentCardResolver,
  JsonRpcTransportFactory,
  RestTransportFactory,
  type Client,
} from "@a2a-js/sdk/client";
import {
  domainError,
  err,
  ok,
  type IRemoteAgentClient,
  type IRemoteAgentSecretStore,
  type RemoteAgent,
  type RemoteAgentCallContext,
  type RemoteAgentMessage,
  type RemoteAgentSnapshot,
  type RemoteAgentSummary,
  type Result,
} from "@wayfinder/domain";
import { OAuthClientCredentialsTokenSource } from "../mcp/oauth-client-credentials-token-source";
import { buildGuardedAgentFetch, resolveHostAddresses, type FetchUrl, type ResolveHost } from "./guarded-agent-fetch";
import { readSendResult, readTask } from "./read-agent-reply";

const LEGACY_COMPAT = { enabled: true };

const part = (content: Part["content"], mediaType: string): Part => ({
  content,
  metadata: undefined,
  filename: "",
  mediaType,
});

const buildRequest = (message: RemoteAgentMessage): SendMessageRequest => ({
  tenant: "",
  message: {
    messageId: message.messageId,
    contextId: message.contextId ?? "",
    taskId: message.taskId ?? "",
    role: Role.ROLE_USER,
    parts: [
      part({ $case: "text", value: message.text }, "text/plain"),
      ...(message.data ? [part({ $case: "data", value: message.data }, "application/json")] : []),
    ],
    metadata: undefined,
    extensions: [],
    referenceTaskIds: [],
  },
  configuration: {
    acceptedOutputModes: ["application/json", "text/plain"],
    taskPushNotificationConfig: undefined,
    // Ask for the task back at once; the scheduler tick polls it.
    returnImmediately: true,
  },
  metadata: undefined,
});

// Calls registered agents through the official A2A SDK (ADR-071 §9), over JSON-RPC
// or HTTP+JSON, with agents still on protocol 0.3 supported. The Agent Card is read
// afresh for each call, so an agent's owner can move or change it. One instance per
// process, so its OAuth token cache is shared.
export class A2aAgentClient implements IRemoteAgentClient {
  constructor(
    private readonly secrets: IRemoteAgentSecretStore,
    private readonly tokenSource = new OAuthClientCredentialsTokenSource(),
    private readonly resolveHost: ResolveHost = resolveHostAddresses,
    private readonly fetchUrl: FetchUrl = (url, init) => fetch(url, init),
  ) {}

  async describe(agent: RemoteAgent): Promise<Result<RemoteAgentSummary>> {
    return this.call(agent, async (connection) => {
      const card = await connection.resolver.resolve(agent.cardUrl, "");
      // Building the client checks that Wayfinder speaks one of the agent's transports.
      await connection.factory.createFromAgentCard(card);
      return {
        name: card.name,
        description: card.description ?? "",
        skills: (card.skills ?? []).map((skill) => ({ name: skill.name, description: skill.description ?? "" })),
      };
    });
  }

  async sendMessage(
    agent: RemoteAgent,
    message: RemoteAgentMessage,
    _context: RemoteAgentCallContext,
  ): Promise<Result<RemoteAgentSnapshot>> {
    return this.withClient(agent, async (client) => readSendResult(await client.sendMessage(buildRequest(message))));
  }

  async getTask(agent: RemoteAgent, taskId: string): Promise<Result<RemoteAgentSnapshot>> {
    return this.withClient(agent, async (client) =>
      readTask(await client.getTask({ tenant: "", id: taskId, historyLength: 0 })),
    );
  }

  async cancelTask(agent: RemoteAgent, taskId: string): Promise<Result<void>> {
    return this.withClient(agent, async (client) => {
      await client.cancelTask({ tenant: "", id: taskId, metadata: undefined });
    });
  }

  private withClient<T>(agent: RemoteAgent, run: (client: Client) => Promise<T>): Promise<Result<T>> {
    return this.call(agent, async ({ factory }) => run(await factory.createFromUrl(agent.cardUrl, "")));
  }

  // One time limit covers the whole call: the Agent Card, then the request.
  private async call<T>(
    agent: RemoteAgent,
    run: (connection: { resolver: DefaultAgentCardResolver; factory: ClientFactory }) => Promise<T>,
  ): Promise<Result<T>> {
    const headers = await this.signInHeaders(agent);
    if (headers.error) return headers;
    const signal = AbortSignal.timeout(agent.requestTimeoutMs);
    const fetchImpl = buildGuardedAgentFetch({
      registeredUrl: agent.cardUrl,
      headers: headers.data,
      signal,
      resolveHost: this.resolveHost,
      fetchUrl: this.fetchUrl,
    });
    const options = { fetchImpl, legacyCompat: LEGACY_COMPAT };
    const resolver = new DefaultAgentCardResolver(options);
    const factory = new ClientFactory({
      transports: [new JsonRpcTransportFactory(options), new RestTransportFactory(options)],
      cardResolver: resolver,
    });
    try {
      return ok(await run({ resolver, factory }));
    } catch (cause) {
      const reason = signal.aborted
        ? `It did not answer within ${Math.round(agent.requestTimeoutMs / 1000)} seconds.`
        : cause instanceof Error
          ? cause.message
          : "It did not answer.";
      return err(domainError("INFRA_FAILURE", `The agent "${agent.label}" could not be reached. ${reason}`, cause));
    }
  }

  private async signInHeaders(agent: RemoteAgent): Promise<Result<Record<string, string>>> {
    const secrets = await this.secrets.get(agent.id);
    if (secrets.error) return secrets;
    const { headers, bearerToken, oauthClientSecret } = secrets.data;
    if (!agent.oauth) return ok(bearerToken ? { ...headers, Authorization: `Bearer ${bearerToken}` } : headers);
    if (!oauthClientSecret) {
      return err(domainError("VALIDATION_FAILED", "This agent's OAuth client secret is missing. Save it again."));
    }
    const accessToken = await this.tokenSource.accessToken(agent.id, agent.oauth, oauthClientSecret);
    if (accessToken.error) return accessToken;
    return ok({ ...headers, Authorization: `Bearer ${accessToken.data}` });
  }
}
