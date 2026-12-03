import type { AgentSummary } from "../entities/agent";
import type { A2aTaskHandle } from "../entities/session";
import type { Result } from "../result";

export interface IAgentDirectory {
  // Whether this install lists any A2A agents at all.
  isConfigured(): boolean;
  listAgents(): Promise<Result<AgentSummary[]>>;
}

// A polled A2A task, reduced to what a step needs: still running, or finished
// with the fields the agent returned (data parts) and its words (text parts).
export type A2aTaskOutcome =
  | { status: "running" }
  | { status: "completed" | "failed"; data: Record<string, unknown>; message?: string };

// One step waiting on an A2A agent's task.
export interface PendingA2aTask {
  sessionId: string;
  correlationId: string;
  nodeId: string;
  task: A2aTaskHandle;
}

export interface PendingA2aTaskSource {
  // Up to `limit` waiting tasks, those asked about least recently (or never) first.
  listPendingA2aTasks(limit: number): Promise<Result<PendingA2aTask[]>>;
  // Records when a still-waiting task was last asked about (A2aTaskHandle.lastPolledAt).
  markA2aTaskPolled(sessionId: string, correlationId: string, polledAt: string): Promise<Result<void>>;
}

export interface IA2aTaskClient {
  getTask(handle: A2aTaskHandle): Promise<Result<A2aTaskOutcome>>;
  // Best effort: an agent may not support cancelling.
  cancelTask(handle: A2aTaskHandle): Promise<void>;
}
