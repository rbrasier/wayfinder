import type { AgentTask, AgentTaskPatch, AgentTaskState, NewAgentTask } from "../entities/agent-task";
import type { Result } from "../result";

export interface ClaimAgentTasksInput {
  readonly now: Date;
  readonly limit: number;
  // A working task polled after this is left for the next tick.
  readonly polledBefore: Date;
  // A claim older than this belonged to a worker that died.
  readonly claimExpiredBefore: Date;
}

export interface IAgentTaskRepository {
  create(task: NewAgentTask): Promise<Result<AgentTask>>;
  findById(id: string): Promise<Result<AgentTask | null>>;
  findLatest(sessionId: string, nodeId: string): Promise<Result<AgentTask | null>>;
  listBySession(sessionId: string): Promise<Result<AgentTask[]>>;
  // Applies the patch only while the task is in one of `from`; null when another
  // writer moved it first.
  transition(id: string, from: readonly AgentTaskState[], patch: AgentTaskPatch): Promise<Result<AgentTask | null>>;
  // Leases tasks with something to do: queued, due a poll, left mid-send by a
  // dead worker, finished but not moved past, or whose session has moved on.
  claimDue(input: ClaimAgentTasksInput): Promise<Result<AgentTask[]>>;
  // The same lease for one task, or null when it is held or has nothing to do.
  claimOne(id: string, input: Omit<ClaimAgentTasksInput, "limit">): Promise<Result<AgentTask | null>>;
}
