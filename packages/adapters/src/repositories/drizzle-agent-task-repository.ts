import {
  domainError,
  err,
  ok,
  type AgentTask,
  type AgentTaskPatch,
  type AgentTaskState,
  type ClaimAgentTasksInput,
  type IAgentTaskRepository,
  type NewAgentTask,
  type Result,
} from "@wayfinder/domain";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Database } from "../db/client";
import { job_agent_tasks } from "../db/schema/job";
import { app_sessions } from "../db/schema/wayfinder";

type AgentTaskRow = typeof job_agent_tasks.$inferSelect;

const toAgentTask = (row: AgentTaskRow): AgentTask => ({
  id: row.id,
  sessionId: row.session_id,
  flowId: row.flow_id,
  nodeId: row.node_id,
  agentId: row.agent_id,
  agentName: row.agent_name,
  agentClassification: row.agent_classification,
  attempt: row.attempt,
  correlationId: row.correlation_id,
  state: row.state,
  request: row.request,
  outboundMessageId: row.outbound_message_id,
  remoteTaskId: row.remote_task_id,
  remoteContextId: row.remote_context_id,
  exchange: row.exchange,
  draftResult: row.draft_result,
  failureReason: row.failure_reason,
  actorId: row.actor_id,
  approvedByUserId: row.approved_by_user_id,
  approvedAt: row.approved_at,
  awaitingUserId: row.awaiting_user_id,
  deadlineAt: row.deadline_at,
  waitingSince: row.waiting_since,
  lastPolledAt: row.last_polled_at,
  claimedAt: row.claimed_at,
  finishedAt: row.finished_at,
  consumedAt: row.consumed_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

// Undefined entries are left out of the UPDATE, so only what the patch names is
// written.
const patchColumns = (patch: AgentTaskPatch): Partial<typeof job_agent_tasks.$inferInsert> => ({
  state: patch.state,
  outbound_message_id: patch.outboundMessageId,
  remote_task_id: patch.remoteTaskId,
  remote_context_id: patch.remoteContextId,
  exchange: patch.exchange,
  draft_result: patch.draftResult,
  failure_reason: patch.failureReason,
  approved_by_user_id: patch.approvedByUserId,
  approved_at: patch.approvedAt,
  awaiting_user_id: patch.awaitingUserId,
  deadline_at: patch.deadlineAt,
  waiting_since: patch.waitingSince,
  last_polled_at: patch.lastPolledAt,
  claimed_at: patch.claimedAt,
  finished_at: patch.finishedAt,
  consumed_at: patch.consumedAt,
});

type ClaimWindow = Omit<ClaimAgentTasksInput, "limit">;

const sessionMovedOn = sql`EXISTS (
  SELECT 1 FROM ${app_sessions}
  WHERE ${app_sessions.id} = ${job_agent_tasks.session_id}
    AND (${app_sessions.status} <> 'active' OR ${app_sessions.current_node_id} IS DISTINCT FROM ${job_agent_tasks.node_id})
)`;

// `sending` is due only through an expired claim: a live one is still being sent.
export const agentTaskDueCondition = (window: ClaimWindow): SQL => sql`
  (${job_agent_tasks.claimed_at} IS NULL OR ${job_agent_tasks.claimed_at} < ${window.claimExpiredBefore.toISOString()}::timestamptz)
  AND (
    ${job_agent_tasks.state} IN ('queued', 'sending')
    OR (${job_agent_tasks.state} = 'working' AND (
      ${job_agent_tasks.last_polled_at} IS NULL
      OR ${job_agent_tasks.last_polled_at} < ${window.polledBefore.toISOString()}::timestamptz
    ))
    OR (${job_agent_tasks.state} = 'succeeded' AND ${job_agent_tasks.consumed_at} IS NULL)
    OR (${job_agent_tasks.state} IN ('working', 'needs_approval', 'needs_reply', 'needs_result') AND ${sessionMovedOn})
  )`;

// The `job_agent_tasks` table (ADR-071 §3). Never throws.
export class DrizzleAgentTaskRepository implements IAgentTaskRepository {
  constructor(private readonly db: Database) {}

  async create(task: NewAgentTask): Promise<Result<AgentTask>> {
    try {
      const [row] = await this.db
        .insert(job_agent_tasks)
        .values({
          session_id: task.sessionId,
          flow_id: task.flowId,
          node_id: task.nodeId,
          agent_id: task.agentId,
          agent_name: task.agentName,
          agent_classification: task.agentClassification,
          attempt: task.attempt,
          correlation_id: task.correlationId,
          request: task.request,
          actor_id: task.actorId,
          approved_by_user_id: task.approvedByUserId,
          approved_at: task.approvedAt,
          deadline_at: task.deadlineAt,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) return err(domainError("CONFLICT", "This step has already been handed to its agent."));
      return ok(toAgentTask(row));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to store the agent task.", cause));
    }
  }

  async findById(id: string): Promise<Result<AgentTask | null>> {
    return this.readOne(eq(job_agent_tasks.id, id));
  }

  async findLatest(sessionId: string, nodeId: string): Promise<Result<AgentTask | null>> {
    return this.readOne(and(eq(job_agent_tasks.session_id, sessionId), eq(job_agent_tasks.node_id, nodeId)));
  }

  async listBySession(sessionId: string): Promise<Result<AgentTask[]>> {
    try {
      const rows = await this.db
        .select()
        .from(job_agent_tasks)
        .where(eq(job_agent_tasks.session_id, sessionId))
        .orderBy(asc(job_agent_tasks.created_at));
      return ok(rows.map(toAgentTask));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list the session's agent tasks.", cause));
    }
  }

  async transition(
    id: string,
    from: readonly AgentTaskState[],
    patch: AgentTaskPatch,
  ): Promise<Result<AgentTask | null>> {
    try {
      const [row] = await this.db
        .update(job_agent_tasks)
        .set({ ...patchColumns(patch), updated_at: new Date() })
        .where(and(eq(job_agent_tasks.id, id), inArray(job_agent_tasks.state, [...from])))
        .returning();
      return ok(row ? toAgentTask(row) : null);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to update the agent task.", cause));
    }
  }

  async claimDue(input: ClaimAgentTasksInput): Promise<Result<AgentTask[]>> {
    return this.claim(agentTaskDueCondition(input), input.limit, input.now);
  }

  async claimOne(id: string, input: ClaimWindow): Promise<Result<AgentTask | null>> {
    const claimed = await this.claim(sql`${job_agent_tasks.id} = ${id} AND ${agentTaskDueCondition(input)}`, 1, input.now);
    return claimed.error ? claimed : ok(claimed.data[0] ?? null);
  }

  // Selected with FOR UPDATE SKIP LOCKED, so two workers never lease one task.
  private async claim(due: SQL, limit: number, now: Date): Promise<Result<AgentTask[]>> {
    try {
      const rows = await this.db
        .update(job_agent_tasks)
        .set({ claimed_at: now, updated_at: now })
        .where(
          sql`${job_agent_tasks.id} IN (
            SELECT ${job_agent_tasks.id} FROM ${job_agent_tasks}
            WHERE ${due}
            ORDER BY ${job_agent_tasks.last_polled_at} ASC NULLS FIRST, ${job_agent_tasks.created_at} ASC
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
          )`,
        )
        .returning();
      return ok(rows.map(toAgentTask));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to claim agent tasks.", cause));
    }
  }

  private async readOne(where: SQL | undefined): Promise<Result<AgentTask | null>> {
    try {
      const [row] = await this.db
        .select()
        .from(job_agent_tasks)
        .where(where)
        .orderBy(desc(job_agent_tasks.attempt))
        .limit(1);
      return ok(row ? toAgentTask(row) : null);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to read the agent task.", cause));
    }
  }
}
