import type { AgentAnswerPart } from "../entities/agent-answer";
import type { RemoteAgent } from "../entities/remote-agent";
import type { Result } from "../result";

export interface RemoteAgentSummary {
  readonly name: string;
  readonly description: string;
  readonly skills: Array<{ readonly name: string; readonly description: string }>;
}

export interface RemoteAgentMessage {
  // Stored before the send, so an agent can spot a repeat.
  readonly messageId: string;
  readonly text: string;
  readonly data: Record<string, unknown> | null;
  // Set when the message answers a question on a task the agent already has.
  readonly taskId: string | null;
  readonly contextId: string | null;
}

export interface RemoteAgentSnapshot {
  readonly status: "working" | "needs_reply" | "completed" | "failed";
  readonly taskId: string | null;
  readonly contextId: string | null;
  // The question, the refusal or the closing words.
  readonly statusText: string;
  // Everything a completed task answered with; empty otherwise.
  readonly answer: AgentAnswerPart[];
}

// Who the call is for, recorded on its audit row.
export interface RemoteAgentCallContext {
  readonly actorId: string | null;
  readonly sessionId: string;
  readonly flowId: string;
  readonly nodeId: string;
  readonly agentTaskId: string;
}

// Talks to a registered agent over A2A (ADR-071 §9). Never throws.
export interface IRemoteAgentClient {
  describe(agent: RemoteAgent): Promise<Result<RemoteAgentSummary>>;
  sendMessage(
    agent: RemoteAgent,
    message: RemoteAgentMessage,
    context: RemoteAgentCallContext,
  ): Promise<Result<RemoteAgentSnapshot>>;
  getTask(agent: RemoteAgent, taskId: string): Promise<Result<RemoteAgentSnapshot>>;
  cancelTask(agent: RemoteAgent, taskId: string): Promise<Result<void>>;
}
