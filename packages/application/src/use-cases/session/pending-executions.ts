import {
  domainError,
  err,
  type ISessionRepository,
  type PendingExecutions,
  type Result,
  type Session,
  type SessionUpdate,
} from "@wayfinder/domain";

export type SessionExtras = Pick<SessionUpdate, "status" | "currentNodeId" | "graphCheckpoint">;

// The pending-executions blob is read-modify-written by concurrent auto/MCP
// dispatches and callbacks, so every write is optimistically versioned and
// reloads once on a lost race (scaling wall #3). Each attempt re-reads the
// session and hands the latest blob to `change`, so no writer restores a stale
// snapshot over another's entry.
export const updatePendingExecutions = async (
  sessions: ISessionRepository,
  sessionId: string,
  change: (pending: PendingExecutions) => PendingExecutions,
  extras: SessionExtras = {},
): Promise<Result<Session>> => {
  let lastError = domainError("CONFLICT", "Session was modified concurrently.");
  for (let attempt = 0; attempt < 2; attempt++) {
    const sessionResult = await sessions.findById(sessionId);
    if (sessionResult.error) return sessionResult;
    if (!sessionResult.data) return err(domainError("NOT_FOUND", "Session not found."));
    const session = sessionResult.data;

    const updated = await sessions.update(sessionId, {
      ...extras,
      pendingExecutions: change({ ...session.pendingExecutions }),
      expectedVersion: session.version,
    });
    if (!updated.error) return updated;
    if (updated.error.code !== "CONFLICT") return updated;
    lastError = updated.error;
  }
  return err(lastError);
};

export const withoutEntry =
  (correlationId: string) =>
  (pending: PendingExecutions): PendingExecutions => {
    const remaining = { ...pending };
    delete remaining[correlationId];
    return remaining;
  };
