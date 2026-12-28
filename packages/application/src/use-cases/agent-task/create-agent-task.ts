import {
  domainError,
  err,
  type AgentTask,
  type IUnitOfWork,
  type NewAgentTask,
  type Result,
  type TransactionalRepositories,
} from "@wayfinder/domain";

// Stores an attempt and its pending entry together: the entry keeps the
// stalled-run sweep away for as long as the attempt is open. `replaces.close` runs first
// in the same transaction, for the attempt this one replaces.
export const createAgentTask = (
  unitOfWork: IUnitOfWork,
  now: Date,
  task: NewAgentTask,
  replaces?: {
    correlationId: string;
    close: (repositories: TransactionalRepositories) => Promise<Result<unknown>>;
  },
): Promise<Result<AgentTask>> =>
  unitOfWork.withTransaction(async (repositories) => {
    const closed = await replaces?.close(repositories);
    if (closed?.error) return err(closed.error);

    const created = await repositories.agentTasks.create(task);
    if (created.error) return created;
    const session = await repositories.sessions.findById(task.sessionId);
    if (session.error) return session;
    if (!session.data) return err(domainError("NOT_FOUND", "Session not found."));

    const pendingExecutions = { ...session.data.pendingExecutions };
    if (replaces) delete pendingExecutions[replaces.correlationId];
    pendingExecutions[task.correlationId] = { nodeId: task.nodeId, status: "pending", sentAt: now.toISOString() };
    const updated = await repositories.sessions.update(task.sessionId, {
      pendingExecutions,
      expectedVersion: session.data.version,
    });
    return updated.error ? updated : created;
  });
