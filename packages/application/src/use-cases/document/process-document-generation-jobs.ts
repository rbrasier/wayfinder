import {
  DOCUMENT_GENERATION_MAX_ATTEMPTS,
  domainError,
  err,
  documentGenerationLeaseCutoff,
  ok,
  outcomeOfFailedDocumentGeneration,
  type DocumentGenerationJob,
  type DocumentGenerationJobStage,
  type IDocumentGenerationJobQueue,
  type Result,
} from "@wayfinder/domain";

export interface DocumentGenerationProgress {
  recordStage(stage: DocumentGenerationJobStage): Promise<void>;
}

// Does the job's work: generate the completed step's document, then open the next
// step. Injected because that machinery lives in the web app, not here.
export type DocumentGenerationRunner = (
  job: DocumentGenerationJob,
  progress: DocumentGenerationProgress,
) => Promise<Result<void>>;

export interface ProcessDocumentGenerationJobsDependencies {
  queue: IDocumentGenerationJobQueue;
  run: DocumentGenerationRunner;
  // Settles the milestone message as failed, which offers Regenerate.
  failDocument: (job: DocumentGenerationJob) => Promise<void>;
  now: () => Date;
}

const EXHAUSTED_MESSAGE = `The run did not finish within its lease on attempt ${DOCUMENT_GENERATION_MAX_ATTEMPTS}.`;

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

// Runs the durable document-generation jobs Proceed writes. `runNow` starts one
// straight after Proceed; `execute` is the scheduler tick's sweep, which picks up
// jobs a restart or a frozen Lambda left behind and fails those out of attempts.
export class ProcessDocumentGenerationJobs {
  constructor(private readonly dependencies: ProcessDocumentGenerationJobsDependencies) {}

  async runNow(jobId: string): Promise<Result<{ ran: boolean }>> {
    const claimed = await this.dependencies.queue.claimById(jobId);
    if (claimed.error) return claimed;
    if (!claimed.data) return ok({ ran: false });
    await this.runClaimed(claimed.data);
    return ok({ ran: true });
  }

  async execute(input: { limit: number }): Promise<Result<{ ran: number; exhausted: number }>> {
    const { queue, now } = this.dependencies;
    const leaseCutoff = documentGenerationLeaseCutoff(now());

    const exhausted = await queue.listExhausted(leaseCutoff, DOCUMENT_GENERATION_MAX_ATTEMPTS);
    if (exhausted.error) return exhausted;
    for (const job of exhausted.data) await this.fail(job, EXHAUSTED_MESSAGE);

    const claimed = await queue.claimDue(input.limit, leaseCutoff, DOCUMENT_GENERATION_MAX_ATTEMPTS);
    if (claimed.error) return claimed;
    // One at a time: on Lambda the tick's request must outlive every run it starts.
    for (const job of claimed.data) await this.runClaimed(job);

    return ok({ ran: claimed.data.length, exhausted: exhausted.data.length });
  }

  private async runClaimed(job: DocumentGenerationJob): Promise<void> {
    const outcome = await this.runSafely(job);
    if (!outcome.error) {
      await this.dependencies.queue.markSucceeded(job.id);
      return;
    }
    if (outcomeOfFailedDocumentGeneration(job.attempts) === "retry") {
      await this.dependencies.queue.requeue(job.id, outcome.error.message);
      return;
    }
    await this.fail(job, outcome.error.message);
  }

  // The runner is web code that may throw; a throw is a failed run like any other.
  private async runSafely(job: DocumentGenerationJob): Promise<Result<void>> {
    const progress: DocumentGenerationProgress = {
      recordStage: async (stage) => {
        await this.dependencies.queue.recordStage(job.id, stage);
      },
    };
    try {
      return await this.dependencies.run(job, progress);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", messageOf(cause), cause));
    }
  }

  private async fail(job: DocumentGenerationJob, message: string): Promise<void> {
    await this.dependencies.queue.markFailed(job.id, message);
    await this.dependencies.failDocument(job);
  }
}
