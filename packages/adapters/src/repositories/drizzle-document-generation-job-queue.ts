import {
  domainError,
  err,
  ok,
  type DocumentGenerationJob,
  type DocumentGenerationJobStage,
  type DocumentGenerationJobStatus,
  type IDocumentGenerationJobQueue,
  type NewDocumentGenerationJob,
  type Result,
} from "@wayfinder/domain";
import { and, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import type { Database } from "../db/client";
import { job_document_generations } from "../db/schema/job";

// A raw `RETURNING` row: the driver hands timestamps back as strings there, as
// Date objects through the query builder.
type Timestamp = Date | string;
export interface DocumentGenerationJobRow {
  id: string;
  session_id: string;
  message_id: string;
  completed_node_id: string;
  new_node_id: string | null;
  actor_id: string;
  actor_is_admin: boolean;
  status: DocumentGenerationJobStatus;
  stage: DocumentGenerationJobStage;
  attempts: number;
  last_error: string | null;
  claimed_at: Timestamp | null;
  finished_at: Timestamp | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

const toDate = (value: Timestamp): Date => (value instanceof Date ? value : new Date(value));
const toOptionalDate = (value: Timestamp | null): Date | null => (value === null ? null : toDate(value));

export const toDocumentGenerationJob = (row: DocumentGenerationJobRow): DocumentGenerationJob => ({
  id: row.id,
  sessionId: row.session_id,
  messageId: row.message_id,
  completedNodeId: row.completed_node_id,
  newNodeId: row.new_node_id,
  actorId: row.actor_id,
  actorIsAdmin: row.actor_is_admin,
  status: row.status,
  stage: row.stage,
  attempts: row.attempts,
  lastError: row.last_error,
  claimedAt: toOptionalDate(row.claimed_at),
  finishedAt: toOptionalDate(row.finished_at),
  createdAt: toDate(row.created_at),
  updatedAt: toDate(row.updated_at),
});

const claimSet = sql`status = 'running', attempts = attempts + 1, claimed_at = now(), updated_at = now()`;

// Atomic claim of a due batch: pending jobs, and running ones whose claim went
// stale with attempts left. FOR UPDATE SKIP LOCKED keeps concurrent ticks apart.
export const buildClaimDueDocumentGenerationJobsStatement = (
  limit: number,
  leaseCutoff: Date,
  maxAttempts: number,
): SQL => sql`
  UPDATE ${job_document_generations}
  SET ${claimSet}
  WHERE id IN (
    SELECT id FROM ${job_document_generations}
    WHERE status = 'pending'
       OR (status = 'running' AND claimed_at < ${leaseCutoff.toISOString()}::timestamptz AND attempts < ${maxAttempts})
    ORDER BY created_at ASC
    LIMIT ${limit}
    FOR UPDATE SKIP LOCKED
  )
  RETURNING *
`;

// Claims one job straight after Proceed, but only if no tick has taken it first.
export const buildClaimDocumentGenerationJobByIdStatement = (id: string): SQL => sql`
  UPDATE ${job_document_generations}
  SET ${claimSet}
  WHERE id IN (
    SELECT id FROM ${job_document_generations}
    WHERE id = ${id} AND status = 'pending'
    FOR UPDATE SKIP LOCKED
  )
  RETURNING *
`;

// The `job_document_generations` queue. Never throws.
export class DrizzleDocumentGenerationJobQueue implements IDocumentGenerationJobQueue {
  constructor(private readonly db: Database) {}

  async enqueue(job: NewDocumentGenerationJob): Promise<Result<DocumentGenerationJob>> {
    try {
      const [inserted] = await this.db
        .insert(job_document_generations)
        .values({
          session_id: job.sessionId,
          message_id: job.messageId,
          completed_node_id: job.completedNodeId,
          new_node_id: job.newNodeId,
          actor_id: job.actorId,
          actor_is_admin: job.actorIsAdmin,
        })
        .onConflictDoNothing({ target: job_document_generations.message_id })
        .returning();
      if (inserted) return ok(toDocumentGenerationJob(inserted));

      const [existing] = await this.db
        .select()
        .from(job_document_generations)
        .where(eq(job_document_generations.message_id, job.messageId));
      if (!existing) return err(domainError("INFRA_FAILURE", "Queued document generation job not found."));
      return ok(toDocumentGenerationJob(existing));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to queue the document generation job.", cause));
    }
  }

  async claimById(id: string): Promise<Result<DocumentGenerationJob | null>> {
    try {
      const rows = (await this.db.execute(
        buildClaimDocumentGenerationJobByIdStatement(id),
      )) as unknown as DocumentGenerationJobRow[];
      const [claimed] = rows;
      return ok(claimed ? toDocumentGenerationJob(claimed) : null);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to claim the document generation job.", cause));
    }
  }

  async claimDue(limit: number, leaseCutoff: Date, maxAttempts: number): Promise<Result<DocumentGenerationJob[]>> {
    try {
      const rows = (await this.db.execute(
        buildClaimDueDocumentGenerationJobsStatement(limit, leaseCutoff, maxAttempts),
      )) as unknown as DocumentGenerationJobRow[];
      return ok(rows.map(toDocumentGenerationJob));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to claim due document generation jobs.", cause));
    }
  }

  async listExhausted(leaseCutoff: Date, maxAttempts: number): Promise<Result<DocumentGenerationJob[]>> {
    try {
      const rows = await this.db
        .select()
        .from(job_document_generations)
        .where(
          and(
            eq(job_document_generations.status, "running"),
            lt(job_document_generations.claimed_at, leaseCutoff),
            gte(job_document_generations.attempts, maxAttempts),
          ),
        );
      return ok(rows.map(toDocumentGenerationJob));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list exhausted document generation jobs.", cause));
    }
  }

  async recordStage(id: string, stage: DocumentGenerationJobStage): Promise<Result<void>> {
    return this.update(id, { stage }, "Failed to record the document generation job's stage.");
  }

  async markSucceeded(id: string): Promise<Result<void>> {
    return this.update(
      id,
      { status: "succeeded", last_error: null, finished_at: new Date() },
      "Failed to record the document generation job's outcome.",
    );
  }

  async requeue(id: string, message: string): Promise<Result<void>> {
    return this.update(
      id,
      { status: "pending", last_error: message, claimed_at: null },
      "Failed to re-queue the document generation job.",
    );
  }

  async markFailed(id: string, message: string): Promise<Result<void>> {
    return this.update(
      id,
      { status: "failed", last_error: message, finished_at: new Date() },
      "Failed to record the document generation job's outcome.",
    );
  }

  private async update(
    id: string,
    values: Partial<typeof job_document_generations.$inferInsert>,
    failureMessage: string,
  ): Promise<Result<void>> {
    try {
      await this.db
        .update(job_document_generations)
        .set({ ...values, updated_at: new Date() })
        .where(eq(job_document_generations.id, id));
      return ok(undefined);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", failureMessage, cause));
    }
  }
}
