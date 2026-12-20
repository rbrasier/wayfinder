import { describe, expect, it, vi } from "vitest";
import {
  DOCUMENT_GENERATION_LEASE_MS,
  DOCUMENT_GENERATION_MAX_ATTEMPTS,
  domainError,
  err,
  ok,
  type DocumentGenerationJob,
  type IDocumentGenerationJobQueue,
} from "@wayfinder/domain";
import { ProcessDocumentGenerationJobs, type DocumentGenerationRunner } from "./process-document-generation-jobs";

const now = new Date("2026-12-20T12:00:00.000Z");

const job = (overrides: Partial<DocumentGenerationJob> = {}): DocumentGenerationJob => ({
  id: "job-1",
  sessionId: "sess-1",
  messageId: "msg-1",
  completedNodeId: "node-1",
  newNodeId: "node-2",
  actorId: "user-1",
  actorIsAdmin: false,
  status: "running",
  stage: "document",
  attempts: 1,
  lastError: null,
  claimedAt: now,
  finishedAt: null,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

const buildQueue = (overrides: Partial<IDocumentGenerationJobQueue> = {}) => ({
  enqueue: vi.fn(),
  claimById: vi.fn(async () => ok<DocumentGenerationJob | null>(job())),
  claimDue: vi.fn(async () => ok<DocumentGenerationJob[]>([])),
  listExhausted: vi.fn(async () => ok<DocumentGenerationJob[]>([])),
  recordStage: vi.fn(async () => ok(undefined)),
  markSucceeded: vi.fn(async () => ok(undefined)),
  requeue: vi.fn(async () => ok(undefined)),
  markFailed: vi.fn(async () => ok(undefined)),
  ...overrides,
});

const build = (options: { queue?: ReturnType<typeof buildQueue>; run?: DocumentGenerationRunner } = {}) => {
  const queue = options.queue ?? buildQueue();
  const run = vi.fn(options.run ?? (async () => ok(undefined)));
  const failDocument = vi.fn(async () => undefined);
  const useCase = new ProcessDocumentGenerationJobs({ queue, run, failDocument, now: () => now });
  return { queue, run, failDocument, useCase };
};

describe("ProcessDocumentGenerationJobs.runNow", () => {
  it("claims the job, runs it and marks it succeeded", async () => {
    const { queue, run, useCase } = build();

    const result = await useCase.runNow("job-1");

    expect(result).toEqual({ data: { ran: true } });
    expect(queue.claimById).toHaveBeenCalledWith("job-1");
    expect(run).toHaveBeenCalledTimes(1);
    expect(queue.markSucceeded).toHaveBeenCalledWith("job-1");
  });

  it("does nothing when another run already holds the job", async () => {
    const queue = buildQueue({ claimById: vi.fn(async () => ok(null)) });
    const { run, useCase } = build({ queue });

    const result = await useCase.runNow("job-1");

    expect(result).toEqual({ data: { ran: false } });
    expect(run).not.toHaveBeenCalled();
  });

  it("lets the runner record how far it got", async () => {
    const { queue, useCase } = build({
      run: async (_job, progress) => {
        await progress.recordStage("next_step");
        return ok(undefined);
      },
    });

    await useCase.runNow("job-1");

    expect(queue.recordStage).toHaveBeenCalledWith("job-1", "next_step");
  });

  it("re-queues a failed run that has attempts left, keeping the error", async () => {
    const { queue, failDocument, useCase } = build({
      run: async () => err(domainError("INFRA_FAILURE", "Template render failed.")),
    });

    await useCase.runNow("job-1");

    expect(queue.requeue).toHaveBeenCalledWith("job-1", "Template render failed.");
    expect(queue.markFailed).not.toHaveBeenCalled();
    expect(failDocument).not.toHaveBeenCalled();
  });

  it("fails the job and its document on the last attempt", async () => {
    const lastAttempt = job({ attempts: DOCUMENT_GENERATION_MAX_ATTEMPTS });
    const queue = buildQueue({ claimById: vi.fn(async () => ok(lastAttempt)) });
    const { failDocument, useCase } = build({
      queue,
      run: async () => err(domainError("INFRA_FAILURE", "Template render failed.")),
    });

    await useCase.runNow("job-1");

    expect(queue.markFailed).toHaveBeenCalledWith("job-1", "Template render failed.");
    expect(failDocument).toHaveBeenCalledWith(lastAttempt);
    expect(queue.requeue).not.toHaveBeenCalled();
  });

  it("treats a runner that throws as a failed run", async () => {
    const { queue, useCase } = build({
      run: async () => {
        throw new Error("Connection reset");
      },
    });

    const result = await useCase.runNow("job-1");

    expect(result).toEqual({ data: { ran: true } });
    expect(queue.requeue).toHaveBeenCalledWith("job-1", "Connection reset");
  });

  it("returns the claim's error", async () => {
    const queue = buildQueue({ claimById: vi.fn(async () => err(domainError("INFRA_FAILURE", "Database down."))) });
    const { useCase } = build({ queue });

    const result = await useCase.runNow("job-1");

    expect(result.error?.message).toBe("Database down.");
  });
});

describe("ProcessDocumentGenerationJobs.execute", () => {
  it("claims due jobs against the lease cutoff and runs each one", async () => {
    const queue = buildQueue({
      claimDue: vi.fn(async () => ok([job({ id: "job-1" }), job({ id: "job-2" })])),
    });
    const { run, useCase } = build({ queue });

    const result = await useCase.execute({ limit: 2 });

    expect(result).toEqual({ data: { ran: 2, exhausted: 0 } });
    expect(queue.claimDue).toHaveBeenCalledWith(
      2,
      new Date(now.getTime() - DOCUMENT_GENERATION_LEASE_MS),
      DOCUMENT_GENERATION_MAX_ATTEMPTS,
    );
    expect(run).toHaveBeenCalledTimes(2);
    expect(queue.markSucceeded).toHaveBeenCalledWith("job-2");
  });

  it("fails jobs whose last claim went stale, and their documents", async () => {
    const stale = job({ id: "job-9", attempts: DOCUMENT_GENERATION_MAX_ATTEMPTS });
    const queue = buildQueue({ listExhausted: vi.fn(async () => ok([stale])) });
    const { failDocument, useCase } = build({ queue });

    const result = await useCase.execute({ limit: 1 });

    expect(result).toEqual({ data: { ran: 0, exhausted: 1 } });
    expect(queue.markFailed).toHaveBeenCalledWith("job-9", expect.stringContaining("did not finish"));
    expect(failDocument).toHaveBeenCalledWith(stale);
  });

  it("returns the claim's error", async () => {
    const queue = buildQueue({ claimDue: vi.fn(async () => err(domainError("INFRA_FAILURE", "Database down."))) });
    const { run, useCase } = build({ queue });

    const result = await useCase.execute({ limit: 1 });

    expect(result.error?.message).toBe("Database down.");
    expect(run).not.toHaveBeenCalled();
  });
});
