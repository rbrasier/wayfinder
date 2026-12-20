import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  buildClaimDocumentGenerationJobByIdStatement,
  buildClaimDueDocumentGenerationJobsStatement,
  toDocumentGenerationJob,
  type DocumentGenerationJobRow,
} from "./drizzle-document-generation-job-queue";

// The claims run against a live DB, so the generated SQL shape is locked in: an
// UPDATE that leases rows with FOR UPDATE SKIP LOCKED, so two runs never take the
// same job, and counts the attempt.
describe("buildClaimDueDocumentGenerationJobsStatement", () => {
  it("claims a bounded, oldest-first batch of pending or stale jobs with attempts left", () => {
    const cutoff = new Date("2026-12-20T11:45:00Z");
    const { sql, params } = new PgDialect().sqlToQuery(buildClaimDueDocumentGenerationJobsStatement(2, cutoff, 3));
    const text = sql.toLowerCase();

    expect(text).toContain("update");
    expect(text).toContain("job_document_generations");
    expect(text).toContain("status = 'running'");
    expect(text).toContain("attempts = attempts + 1");
    expect(text).toContain("claimed_at = now()");
    expect(text).toContain("status = 'pending'");
    expect(text).toContain("claimed_at <");
    expect(text).toContain("attempts <");
    expect(text).toContain("order by");
    expect(text).toContain("for update skip locked");
    expect(text).toContain("returning");
    expect(params).toEqual(expect.arrayContaining([2, 3, cutoff.toISOString()]));
  });
});

describe("buildClaimDocumentGenerationJobByIdStatement", () => {
  it("claims the named job only while it is still pending", () => {
    const { sql, params } = new PgDialect().sqlToQuery(buildClaimDocumentGenerationJobByIdStatement("job-1"));
    const text = sql.toLowerCase();

    expect(text).toContain("update");
    expect(text).toContain("status = 'running'");
    expect(text).toContain("attempts = attempts + 1");
    expect(text).toContain("status = 'pending'");
    expect(text).toContain("for update skip locked");
    expect(params).toContain("job-1");
  });
});

const row = (overrides: Partial<DocumentGenerationJobRow> = {}): DocumentGenerationJobRow => ({
  id: "job-1",
  session_id: "sess-1",
  message_id: "msg-1",
  completed_node_id: "node-1",
  new_node_id: "node-2",
  actor_id: "user-1",
  actor_is_admin: true,
  status: "running",
  stage: "next_step",
  attempts: 2,
  last_error: "Template render failed.",
  claimed_at: new Date("2026-12-20T12:00:00Z"),
  finished_at: null,
  created_at: new Date("2026-12-20T11:00:00Z"),
  updated_at: new Date("2026-12-20T12:00:00Z"),
  ...overrides,
});

describe("toDocumentGenerationJob", () => {
  it("maps a returned row", () => {
    expect(toDocumentGenerationJob(row())).toEqual({
      id: "job-1",
      sessionId: "sess-1",
      messageId: "msg-1",
      completedNodeId: "node-1",
      newNodeId: "node-2",
      actorId: "user-1",
      actorIsAdmin: true,
      status: "running",
      stage: "next_step",
      attempts: 2,
      lastError: "Template render failed.",
      claimedAt: new Date("2026-12-20T12:00:00Z"),
      finishedAt: null,
      createdAt: new Date("2026-12-20T11:00:00Z"),
      updatedAt: new Date("2026-12-20T12:00:00Z"),
    });
  });

  it("reads timestamps a raw query returned as strings", () => {
    const job = toDocumentGenerationJob(
      row({ claimed_at: "2026-12-20T12:00:00Z", created_at: "2026-12-20T11:00:00Z", updated_at: "2026-12-20T12:00:00Z" }),
    );

    expect(job.claimedAt).toEqual(new Date("2026-12-20T12:00:00Z"));
    expect(job.createdAt).toEqual(new Date("2026-12-20T11:00:00Z"));
  });
});
