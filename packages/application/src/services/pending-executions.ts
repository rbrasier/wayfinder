import { domainError, err, type ISessionRepository, type Result, type Session, type SessionUpdate } from "@wayfinder/domain";

// Drops one entry from the pending-executions blob, with any other change that
// belongs with it. Concurrent steps read-modify-write that blob, so the write is
// versioned and reloads once on a lost race.
export const clearPendingExecution = async (
  sessions: Pick<ISessionRepository, "findById" | "update">,
  sessionId: string,
  correlationId: string,
  extra: Pick<SessionUpdate, "status"> = {},
): Promise<Result<Session>> => {
  let conflict = domainError("CONFLICT", "Session was modified concurrently.");
  for (let attempt = 0; attempt < 2; attempt++) {
    const found = await sessions.findById(sessionId);
    if (found.error) return found;
    if (!found.data) return err(domainError("NOT_FOUND", "Session not found."));
    const { [correlationId]: _finished, ...remaining } = found.data.pendingExecutions;
    const updated = await sessions.update(sessionId, {
      ...extra,
      pendingExecutions: remaining,
      expectedVersion: found.data.version,
    });
    if (!updated.error || updated.error.code !== "CONFLICT") return updated;
    conflict = updated.error;
  }
  return err(conflict);
};
