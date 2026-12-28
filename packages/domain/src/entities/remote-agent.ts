import type { OAuthClientSettings } from "./connection-sign-in";

// An agent another team runs, reached over A2A and registered by an admin
// (ADR-071 §2). "Remote" keeps it apart from Wayfinder's own AI.

// A marker, not a gate: authors see it when they pick the agent, and the task,
// the stored result and every audit row record it as it stood at the time.
export type AgentClassification = "internal" | "external";

export type RemoteAgentStatus = "active" | "disabled";

export const DEFAULT_AGENT_REQUEST_TIMEOUT_MS = 30_000;
export const MIN_AGENT_REQUEST_TIMEOUT_MS = 1_000;
export const MAX_AGENT_REQUEST_TIMEOUT_MS = 120_000;

export const isValidAgentRequestTimeout = (timeoutMs: number): boolean =>
  Number.isInteger(timeoutMs) &&
  timeoutMs >= MIN_AGENT_REQUEST_TIMEOUT_MS &&
  timeoutMs <= MAX_AGENT_REQUEST_TIMEOUT_MS;

// Headers the A2A client sets itself, in lower case.
export const RESERVED_AGENT_HEADER_NAMES: readonly string[] = [
  "host",
  "content-length",
  "content-type",
  "accept",
  "a2a-version",
  "a2a-extensions",
];

export interface RemoteAgent {
  readonly id: string;
  readonly label: string;
  // Where the agent publishes its Agent Card.
  readonly cardUrl: string;
  readonly description: string | null;
  readonly classification: AgentClassification;
  readonly status: RemoteAgentStatus;
  readonly requestTimeoutMs: number;
  readonly hasCredential: boolean;
  readonly customHeaderNames: string[];
  readonly oauth: OAuthClientSettings | null;
  readonly createdByUserId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface NewRemoteAgent {
  readonly label: string;
  readonly cardUrl: string;
  readonly description?: string | null;
  readonly classification?: AgentClassification;
  readonly requestTimeoutMs?: number;
  readonly oauth?: OAuthClientSettings;
  readonly createdByUserId?: string | null;
}

export interface RemoteAgentUpdate {
  readonly label?: string;
  readonly cardUrl?: string;
  readonly description?: string | null;
  readonly classification?: AgentClassification;
  readonly requestTimeoutMs?: number;
  // `null` stops the agent using OAuth.
  readonly oauth?: OAuthClientSettings | null;
}

// Why a step may not call this agent now, or null when it may. Checked at
// publish, when a step starts and before every message.
export const agentUnavailableReason = (
  agent: Pick<RemoteAgent, "label" | "status"> | null,
): string | null => {
  if (!agent) return "The agent for this step is no longer registered.";
  if (agent.status !== "active") return `The agent "${agent.label}" is disabled.`;
  return null;
};
