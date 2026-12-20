// The follow-up work an operator's Proceed starts: generate the completed step's
// document, then open the next step. Held as a durable row so a restart, a crash
// or a frozen Lambda leaves something for the scheduler tick to pick up, instead
// of a document stuck on "generating" (job_document_generations).
export type DocumentGenerationJobStatus = "pending" | "running" | "succeeded" | "failed";

// How far a run got, so a retry skips the work already done: the document is not
// generated twice and the next step is not opened twice.
export type DocumentGenerationJobStage = "document" | "next_step";

export interface DocumentGenerationJob {
  readonly id: string;
  readonly sessionId: string;
  // The completed step's milestone message, which carries the document.
  readonly messageId: string;
  readonly completedNodeId: string;
  readonly newNodeId: string | null;
  // The operator who pressed Proceed. The tick has no request scope, so who the
  // work runs for, and whether they were an admin then, travel on the row.
  readonly actorId: string;
  readonly actorIsAdmin: boolean;
  readonly status: DocumentGenerationJobStatus;
  readonly stage: DocumentGenerationJobStage;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly claimedAt: Date | null;
  readonly finishedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface NewDocumentGenerationJob {
  readonly sessionId: string;
  readonly messageId: string;
  readonly completedNodeId: string;
  readonly newNodeId: string | null;
  readonly actorId: string;
  readonly actorIsAdmin: boolean;
}

export const DOCUMENT_GENERATION_MAX_ATTEMPTS = 3;

// A claim older than this belongs to a run that died. It must stay above the
// slowest real generation on a large template, or a live run would be claimed
// a second time.
export const DOCUMENT_GENERATION_LEASE_MS = 15 * 60_000;

export const documentGenerationLeaseCutoff = (now: Date): Date =>
  new Date(now.getTime() - DOCUMENT_GENERATION_LEASE_MS);

// `attempts` counts the claim that just failed, since a claim increments it.
export const outcomeOfFailedDocumentGeneration = (attempts: number): "retry" | "fail" =>
  attempts >= DOCUMENT_GENERATION_MAX_ATTEMPTS ? "fail" : "retry";
