import type {
  DocumentGenerationJob,
  DocumentGenerationJobStage,
  NewDocumentGenerationJob,
} from "../entities/document-generation-job";
import type { Result } from "../result";

// The `job_document_generations` queue. Every claim increments `attempts`, and
// concurrent claimers never receive the same row.
export interface IDocumentGenerationJobQueue {
  // At most one job per milestone message: enqueuing again returns the existing row.
  enqueue(job: NewDocumentGenerationJob): Promise<Result<DocumentGenerationJob>>;
  // Claims this job if it is still pending; null when another run already holds it.
  claimById(id: string): Promise<Result<DocumentGenerationJob | null>>;
  // Claims up to `limit` jobs, oldest first: pending ones, and running ones whose
  // claim is older than `leaseCutoff` with attempts left.
  claimDue(limit: number, leaseCutoff: Date, maxAttempts: number): Promise<Result<DocumentGenerationJob[]>>;
  // Running jobs whose claim went stale on their last attempt.
  listExhausted(leaseCutoff: Date, maxAttempts: number): Promise<Result<DocumentGenerationJob[]>>;
  recordStage(id: string, stage: DocumentGenerationJobStage): Promise<Result<void>>;
  markSucceeded(id: string): Promise<Result<void>>;
  // Back to pending for the next tick, keeping the error.
  requeue(id: string, message: string): Promise<Result<void>>;
  markFailed(id: string, message: string): Promise<Result<void>>;
}
