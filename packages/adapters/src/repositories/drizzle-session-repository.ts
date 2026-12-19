import { and, desc, eq, gte, inArray, lt, notInArray, sql, type SQL } from "drizzle-orm";
import {
  domainError,
  err,
  ok,
  type ClaimTurnResult,
  type ISessionRepository,
  type NewSession,
  type PendingA2aTask,
  type Result,
  type Session,
  type SessionListPage,
  type SessionListPageOptions,
  type SessionMode,
  type SessionUpdate,
} from "@wayfinder/domain";
import type { Database } from "../db/client";
import { app_sessions } from "../db/schema/wayfinder";

// Hard ceiling on the paginated page size regardless of what the caller
// requests: keeps one huge query from starving the pool if a client sends
// `limit: 1000000`. The default the caller picks stays well below this.
const MAX_PAGE_LIMIT = 500;

// Cursor encoding: "{updated_at ISO}_{id}". Opaque to callers — they only
// hand it back. Kept in one place so the encode/decode never drift.
const encodeCursor = (row: { updated_at: Date; id: string }): string =>
  `${row.updated_at.toISOString()}_${row.id}`;

const decodeCursor = (
  cursor: string | undefined,
): { updatedAt: Date; id: string } | null => {
  if (!cursor) return null;
  const underscore = cursor.indexOf("_");
  if (underscore < 0) return null;
  const iso = cursor.slice(0, underscore);
  const id = cursor.slice(underscore + 1);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || id.length === 0) return null;
  return { updatedAt: date, id };
};

const clampLimit = (limit: number): number => {
  if (!Number.isFinite(limit) || limit <= 0) return 1;
  return Math.min(Math.floor(limit), MAX_PAGE_LIMIT);
};

// Keyset predicate — "strictly after" the cursor in the (updated_at DESC, id
// DESC) sort. Newer rows come first; the tiebreak on id keeps the sort
// total and ensures no row is repeated or skipped across page boundaries.
const cursorPredicate = (
  cursor: { updatedAt: Date; id: string } | null,
): SQL | undefined =>
  cursor
    ? sql`(${app_sessions.updated_at}, ${app_sessions.id}) < (${cursor.updatedAt.toISOString()}, ${cursor.id})`
    : undefined;

// Take the lease only if it is free (no active turn) or the current stamp is
// older than the lease window — the crash-recovery takeover. The window is a
// parameter multiplied by a 1-second interval so it stays parameterised (an
// interval literal cannot bind a value directly). RETURNING lets the caller tell
// a win (a row) from a loss (no row).
export const buildClaimTurnStatement = (
  sessionId: string,
  turnId: string,
  userId: string,
  leaseSeconds: number,
): SQL => sql`
  UPDATE ${app_sessions}
  SET ${sql.identifier("active_turn_id")} = ${turnId},
      ${sql.identifier("active_turn_claimed_by")} = ${userId},
      ${sql.identifier("active_turn_claimed_at")} = now()
  WHERE ${app_sessions.id} = ${sessionId}
    AND (
      ${app_sessions.active_turn_id} IS NULL
      OR ${app_sessions.active_turn_claimed_at} < now() - (${leaseSeconds} * interval '1 second')
    )
  RETURNING *
`;

// Extend the lease, but only for the row that still holds this exact turn — a
// stale holder must never push a newer claim's expiry out.
export const buildHeartbeatTurnStatement = (sessionId: string, turnId: string): SQL => sql`
  UPDATE ${app_sessions}
  SET ${sql.identifier("active_turn_claimed_at")} = now()
  WHERE ${app_sessions.id} = ${sessionId}
    AND ${app_sessions.active_turn_id} = ${turnId}
`;

// Records when the poll last asked about an entry's A2A task. A single-path
// jsonb_set leaves every other entry alone, and touches neither updated_at (the
// session lists' order) nor the version (no versioned writer loses a race to a poll).
export const buildMarkA2aTaskPolledStatement = (sessionId: string, correlationId: string, polledAt: string): SQL => sql`
  UPDATE ${app_sessions}
  SET ${sql.identifier("pending_executions")} = jsonb_set(
    ${app_sessions.pending_executions},
    ARRAY[${correlationId}, 'a2aTask', 'lastPolledAt']::text[],
    to_jsonb(${polledAt}::text)
  )
  WHERE ${app_sessions.id} = ${sessionId}
    AND ${app_sessions.pending_executions} -> ${correlationId} ? 'a2aTask'
`;

// Oldest last-asked task first; a never-asked task ('') before any asked one.
export const pendingA2aTasksOrder: SQL = sql`(
  SELECT min(coalesce(entry.value -> 'a2aTask' ->> 'lastPolledAt', ''))
  FROM jsonb_each(${app_sessions.pending_executions}) AS entry
  WHERE entry.value ? 'a2aTask'
) ASC`;

// Release the lease, guarded on turn id for the same reason: a late release from
// a superseded turn must not wipe the current holder's claim.
export const buildReleaseTurnStatement = (sessionId: string, turnId: string): SQL => sql`
  UPDATE ${app_sessions}
  SET ${sql.identifier("active_turn_id")} = NULL,
      ${sql.identifier("active_turn_claimed_by")} = NULL,
      ${sql.identifier("active_turn_claimed_at")} = NULL
  WHERE ${app_sessions.id} = ${sessionId}
    AND ${app_sessions.active_turn_id} = ${turnId}
`;

// The isolation predicate (ADR-048 §4). Exported and shared by every list path
// so the rendered SQL can be asserted without a live database, exactly as the
// turn-lease statements above are. `findById` deliberately has no equivalent:
// the test modal must be able to load the run it just started, so authorisation
// guards that path instead.
export const sessionModePredicate = (mode: SessionMode = "live"): SQL =>
  eq(app_sessions.mode, mode);

export const buildListByUserWhere = (userId: string, mode: SessionMode = "live"): SQL =>
  and(eq(app_sessions.user_id, userId), sessionModePredicate(mode))!;

export const buildListAllWhere = (mode: SessionMode = "live"): SQL => sessionModePredicate(mode);

export const buildListByUserPageWhere = (
  userId: string,
  mode: SessionMode,
  cursor: SQL | undefined,
): SQL => {
  const clauses: SQL[] = [eq(app_sessions.user_id, userId), sessionModePredicate(mode)];
  if (cursor) clauses.push(cursor);
  return and(...clauses)!;
};

export const buildListAllPageWhere = (mode: SessionMode, cursor: SQL | undefined): SQL => {
  const clauses: SQL[] = [sessionModePredicate(mode)];
  if (cursor) clauses.push(cursor);
  return and(...clauses)!;
};

export const toSessionEntity = (row: typeof app_sessions.$inferSelect): Session => ({
  id: row.id,
  flowId: row.flow_id,
  userId: row.user_id,
  status: row.status,
  mode: row.mode,
  title: row.title,
  currentNodeId: row.current_node_id,
  awaitingConfirmationNodeId: row.awaiting_confirmation_node_id ?? null,
  flowVersionId: row.flow_version_id ?? null,
  graphCheckpoint: row.graph_checkpoint ?? null,
  pendingExecutions: row.pending_executions ?? {},
  activeTurnId: row.active_turn_id ?? null,
  activeTurnClaimedBy: row.active_turn_claimed_by ?? null,
  activeTurnClaimedAt: row.active_turn_claimed_at ?? null,
  version: row.version,
  manualEstimateMinutes: row.manual_estimate_minutes ?? null,
  origin: row.origin,
  triggerSourceId: row.trigger_source_id ?? null,
  triggerPayload: row.trigger_payload ?? null,
  runError: row.run_error ?? null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export class DrizzleSessionRepository implements ISessionRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewSession): Promise<Result<Session>> {
    try {
      const [row] = await this.db
        .insert(app_sessions)
        .values({
          flow_id: input.flowId,
          user_id: input.userId,
          mode: input.mode ?? "live",
          title: input.title ?? null,
          current_node_id: input.currentNodeId ?? null,
          flow_version_id: input.flowVersionId ?? null,
          origin: input.origin ?? "manual",
          trigger_source_id: input.triggerSourceId ?? null,
          trigger_payload: input.triggerPayload ?? null,
        })
        .returning();
      if (!row) return err(domainError("INFRA_FAILURE", "Session insert returned no row."));
      return ok(toSessionEntity(row));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to create session.", cause));
    }
  }

  async findById(id: string): Promise<Result<Session | null>> {
    try {
      const [row] = await this.db.select().from(app_sessions).where(eq(app_sessions.id, id));
      return ok(row ? toSessionEntity(row) : null);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to find session.", cause));
    }
  }

  async listByUser(userId: string, mode: SessionMode = "live"): Promise<Result<Session[]>> {
    try {
      const rows = await this.db
        .select()
        .from(app_sessions)
        .where(buildListByUserWhere(userId, mode))
        .orderBy(desc(app_sessions.updated_at));
      return ok(rows.map(toSessionEntity));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list sessions for user.", cause));
    }
  }

  async listAll(mode: SessionMode = "live"): Promise<Result<Session[]>> {
    try {
      const rows = await this.db
        .select()
        .from(app_sessions)
        .where(buildListAllWhere(mode))
        .orderBy(desc(app_sessions.updated_at));
      return ok(rows.map(toSessionEntity));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list all sessions.", cause));
    }
  }

  async listByUserPage(
    userId: string,
    options: SessionListPageOptions,
  ): Promise<Result<SessionListPage<Session>>> {
    try {
      const limit = clampLimit(options.limit);
      const decoded = decodeCursor(options.cursor);
      // Fetch one more row than requested so a full page yields a nextCursor
      // pointing at the first row of the next page; drop that sentinel from
      // the returned items.
      const rows = await this.db
        .select()
        .from(app_sessions)
        .where(buildListByUserPageWhere(userId, options.mode ?? "live", cursorPredicate(decoded)))
        .orderBy(desc(app_sessions.updated_at), desc(app_sessions.id))
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const trimmed = rows.slice(0, limit);
      // Cursor encodes the LAST returned row's key; the next call filters
      // strictly after it under the same DESC sort. Not the (limit+1)th row:
      // the predicate is `<`, so encoding that would silently drop it.
      const nextCursor = hasMore ? encodeCursor(trimmed[trimmed.length - 1]!) : null;
      return ok({ items: trimmed.map(toSessionEntity), nextCursor });
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list sessions for user.", cause));
    }
  }

  async listAllPage(
    options: SessionListPageOptions,
  ): Promise<Result<SessionListPage<Session>>> {
    try {
      const limit = clampLimit(options.limit);
      const decoded = decodeCursor(options.cursor);
      const rows = await this.db
        .select()
        .from(app_sessions)
        .where(buildListAllPageWhere(options.mode ?? "live", cursorPredicate(decoded)))
        .orderBy(desc(app_sessions.updated_at), desc(app_sessions.id))
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const trimmed = rows.slice(0, limit);
      const nextCursor = hasMore ? encodeCursor(trimmed[trimmed.length - 1]!) : null;
      return ok({ items: trimmed.map(toSessionEntity), nextCursor });
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list all sessions.", cause));
    }
  }

  async deleteTestSession(id: string): Promise<Result<void>> {
    try {
      const rows = await this.db
        .delete(app_sessions)
        .where(and(eq(app_sessions.id, id), eq(app_sessions.mode, "test")))
        .returning();
      if (rows.length === 0) {
        return err(domainError("NOT_FOUND", "Test session not found."));
      }
      return ok(undefined);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to delete test session.", cause));
    }
  }

  async listTerminalSince(since: Date | null, limit: number): Promise<Result<Session[]>> {
    try {
      const clauses: SQL[] = [
        // Test runs are excluded here as well as in the capture use case: a test
        // run must never become evidence, and the sweep should not pay to load
        // one only to discard it (ADR-057 §2).
        sessionModePredicate("live"),
        inArray(app_sessions.status, ["complete", "abandoned", "cancelled"]),
      ];
      if (since) clauses.push(gte(app_sessions.updated_at, since));

      const rows = await this.db
        .select()
        .from(app_sessions)
        .where(and(...clauses))
        .orderBy(app_sessions.updated_at)
        .limit(limit);
      return ok(rows.map(toSessionEntity));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list terminal sessions.", cause));
    }
  }

  // Steps waiting on an A2A agent's task, least recently asked about first, for
  // the poll. Sessions that already ended are left out: nothing applies to them.
  async listPendingA2aTasks(limit: number): Promise<Result<PendingA2aTask[]>> {
    try {
      const rows = await this.db
        .select({ id: app_sessions.id, pending: app_sessions.pending_executions })
        .from(app_sessions)
        .where(
          and(
            eq(app_sessions.status, "active"),
            sql`jsonb_path_exists(${app_sessions.pending_executions}, '$.*.a2aTask')`,
          ),
        )
        .orderBy(pendingA2aTasksOrder, app_sessions.updated_at)
        .limit(limit);
      const tasks = rows.flatMap((row) =>
        Object.entries(row.pending ?? {}).flatMap(([correlationId, entry]) =>
          entry.a2aTask ? [{ sessionId: row.id, correlationId, nodeId: entry.nodeId, task: entry.a2aTask }] : [],
        ),
      );
      const lastPolled = (task: PendingA2aTask) => task.task.lastPolledAt ?? "";
      return ok(tasks.sort((first, second) => lastPolled(first).localeCompare(lastPolled(second))).slice(0, limit));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list pending A2A tasks.", cause));
    }
  }

  async markA2aTaskPolled(sessionId: string, correlationId: string, polledAt: string): Promise<Result<void>> {
    try {
      await this.db.execute(buildMarkA2aTaskPolledStatement(sessionId, correlationId, polledAt));
      return ok(undefined);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to record the A2A poll.", cause));
    }
  }

  async listTestSessionsOlderThan(
    cutoff: Date,
    limit: number,
    excludedSessionIds: readonly string[],
  ): Promise<Result<Session[]>> {
    try {
      const clauses: SQL[] = [
        eq(app_sessions.mode, "test"),
        lt(app_sessions.created_at, cutoff),
      ];
      if (excludedSessionIds.length > 0) {
        clauses.push(notInArray(app_sessions.id, [...excludedSessionIds]));
      }
      const rows = await this.db
        .select()
        .from(app_sessions)
        .where(and(...clauses))
        .orderBy(app_sessions.created_at)
        .limit(limit);
      return ok(rows.map(toSessionEntity));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list expired test sessions.", cause));
    }
  }

  async update(id: string, patch: SessionUpdate): Promise<Result<Session>> {
    try {
      // Every write bumps the version so a concurrent optimistic writer holding
      // the prior version loses its conditional update (scaling wall #3).
      const where =
        patch.expectedVersion === undefined
          ? eq(app_sessions.id, id)
          : and(eq(app_sessions.id, id), eq(app_sessions.version, patch.expectedVersion));

      const [row] = await this.db
        .update(app_sessions)
        .set({
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.currentNodeId !== undefined ? { current_node_id: patch.currentNodeId } : {}),
          ...(patch.awaitingConfirmationNodeId !== undefined
            ? { awaiting_confirmation_node_id: patch.awaitingConfirmationNodeId }
            : {}),
          ...(patch.graphCheckpoint !== undefined ? { graph_checkpoint: patch.graphCheckpoint ?? undefined } : {}),
          ...(patch.pendingExecutions !== undefined ? { pending_executions: patch.pendingExecutions } : {}),
          ...(patch.manualEstimateMinutes !== undefined
            ? { manual_estimate_minutes: patch.manualEstimateMinutes }
            : {}),
          ...(patch.runError !== undefined ? { run_error: patch.runError } : {}),
          version: sql`${app_sessions.version} + 1`,
          updated_at: new Date(),
        })
        .where(where)
        .returning();
      if (!row) {
        // With an expected version, no matching row means a concurrent writer won
        // the race (the row exists at a newer version), not that it is missing.
        return patch.expectedVersion === undefined
          ? err(domainError("NOT_FOUND", `Session ${id} not found.`))
          : err(domainError("CONFLICT", `Session ${id} was modified concurrently.`));
      }
      return ok(toSessionEntity(row));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to update session.", cause));
    }
  }

  async claimTurn(
    id: string,
    turnId: string,
    userId: string,
    leaseSeconds: number,
  ): Promise<Result<ClaimTurnResult>> {
    try {
      const rows = (await this.db.execute(
        buildClaimTurnStatement(id, turnId, userId, leaseSeconds),
      )) as unknown as (typeof app_sessions.$inferSelect)[];
      const claimed = rows[0];
      if (claimed) return ok({ claimed: true, session: toSessionEntity(claimed) });

      // Lost the claim — read who holds it so the caller can attribute the 409.
      const [current] = await this.db
        .select({ heldBy: app_sessions.active_turn_claimed_by })
        .from(app_sessions)
        .where(eq(app_sessions.id, id));
      return ok({ claimed: false, heldBy: current?.heldBy ?? null });
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to claim session turn.", cause));
    }
  }

  async heartbeatTurn(id: string, turnId: string): Promise<Result<void>> {
    try {
      await this.db.execute(buildHeartbeatTurnStatement(id, turnId));
      return ok(undefined);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to heartbeat session turn.", cause));
    }
  }

  async releaseTurn(id: string, turnId: string): Promise<Result<void>> {
    try {
      await this.db.execute(buildReleaseTurnStatement(id, turnId));
      return ok(undefined);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to release session turn.", cause));
    }
  }
}
