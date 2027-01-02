import {
  domainError,
  err,
  isAgentTaskOpen,
  ok,
  type AgentTask,
  type AgentTaskPatch,
  type AgentTaskState,
  type ClaimAgentTasksInput,
  type IAgentTaskRepository,
  type NewAgentTask,
  type Result,
} from "@wayfinder/domain";

// Mirrors the SQL repository's conditional writes. Which tasks are due is proven
// against the real SQL; here a task is due when it is not claimed and not over.
export class InMemoryAgentTasks implements IAgentTaskRepository {
  rows = new Map<string, AgentTask>();
  private sequence = 0;

  add(task: AgentTask): void {
    this.rows.set(task.id, task);
  }

  async create(task: NewAgentTask): Promise<Result<AgentTask>> {
    const taken = [...this.rows.values()].some(
      (row) => row.sessionId === task.sessionId && row.nodeId === task.nodeId && row.attempt === task.attempt,
    );
    if (taken) return err(domainError("CONFLICT", "This step has already been handed to its agent."));
    const created: AgentTask = {
      ...task,
      approvedByUserId: task.approvedByUserId ?? null,
      approvedAt: task.approvedAt ?? null,
      id: `task-${(this.sequence += 1)}`,
      state: "queued",
      outboundMessageId: null,
      remoteTaskId: null,
      remoteContextId: null,
      exchange: [],
      draftResult: null,
      failureReason: null,
      awaitingUserId: null,
      waitingSince: null,
      lastPolledAt: null,
      claimedAt: null,
      finishedAt: null,
      consumedAt: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
    this.rows.set(created.id, created);
    return ok(created);
  }

  async findById(id: string): Promise<Result<AgentTask | null>> {
    return ok(this.rows.get(id) ?? null);
  }

  async findLatest(sessionId: string, nodeId: string): Promise<Result<AgentTask | null>> {
    const attempts = [...this.rows.values()].filter((row) => row.sessionId === sessionId && row.nodeId === nodeId);
    return ok(attempts.sort((first, second) => second.attempt - first.attempt)[0] ?? null);
  }

  async listBySession(sessionId: string): Promise<Result<AgentTask[]>> {
    return ok([...this.rows.values()].filter((row) => row.sessionId === sessionId));
  }

  async transition(
    id: string,
    from: readonly AgentTaskState[],
    patch: AgentTaskPatch,
  ): Promise<Result<AgentTask | null>> {
    const row = this.rows.get(id);
    if (!row || !from.includes(row.state)) return ok(null);
    const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    const next: AgentTask = { ...row, ...changes };
    this.rows.set(id, next);
    return ok(next);
  }

  async claimDue(input: ClaimAgentTasksInput): Promise<Result<AgentTask[]>> {
    const due = [...this.rows.values()].filter((row) => this.isDue(row)).slice(0, input.limit);
    return ok(due.map((row) => this.claim(row, input.now)));
  }

  async claimOne(id: string, input: Omit<ClaimAgentTasksInput, "limit">): Promise<Result<AgentTask | null>> {
    const row = this.rows.get(id);
    return ok(row && this.isDue(row) ? this.claim(row, input.now) : null);
  }

  private isDue(row: AgentTask): boolean {
    if (row.claimedAt) return false;
    return isAgentTaskOpen(row.state) || (row.state === "succeeded" && !row.consumedAt);
  }

  private claim(row: AgentTask, now: Date): AgentTask {
    const claimed = { ...row, claimedAt: now };
    this.rows.set(row.id, claimed);
    return claimed;
  }
}
