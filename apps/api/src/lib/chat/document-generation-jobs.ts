import { ProcessDocumentGenerationJobs, type DocumentGenerationProgress } from "@wayfinder/application";
import { domainError, err, ok, type DocumentGenerationJob, type Result } from "@wayfinder/domain";
import type { getContainer } from "#api/lib/container";
import {
  buildGatheredContext,
  generateCompletedStepOutput,
  openNextStep,
  type ApplyAdvanceSideEffectsInput,
} from "#api/http/routes/chat/[sessionId]/stream/turn-helpers";
import { isDocumentStageDone, isNextStepOpened, startsJobsAfterResponse } from "./document-generation-job-stages";
import { runInBackground } from "./run-in-background";

type Container = ReturnType<typeof getContainer>;

// One job per tick keeps a Lambda tick inside its 300 s timeout. On a container
// Proceed starts each job itself, so the tick only sees jobs a restart left behind.
export const DOCUMENT_GENERATION_JOBS_PER_TICK = 1;

const settingValue = async (container: Container, key: string): Promise<string | null> => {
  const setting = await container.repos.systemSettings.get(key);
  return setting.error ? null : (setting.data?.value ?? null);
};

// The tick has no request scope, so everything Proceed had in hand is rebuilt
// from the database: the session as it stands after the advance, and the
// operator's profile and the deployment's prompt settings.
const loadJobInput = async (
  container: Container,
  job: DocumentGenerationJob,
): Promise<Result<ApplyAdvanceSideEffectsInput>> => {
  const loaded = await container.useCases.getSession.execute(job.sessionId);
  if (loaded.error) return loaded;
  if (!loaded.data) return err(domainError("NOT_FOUND", "The job's session no longer exists."));

  const { session, flow, nodes, messages } = loaded.data;
  const completedNode = nodes.find((node) => node.id === job.completedNodeId);
  if (!completedNode) return err(domainError("NOT_FOUND", "The job's completed step is not in the session's flow."));

  const user = await container.repos.users.findById(job.actorId);
  const userProfile =
    user.error || !user.data ? null : { name: user.data.name, role: user.data.role, team: user.data.team };
  const aiConfig = await container.runtimeConfig.getAiConfig();

  return ok({
    container,
    session,
    flow,
    nodes,
    completedNode,
    newNodeId: job.newNodeId,
    fallbackMessages: messages,
    gatheredContext: buildGatheredContext(messages),
    organisationName: await settingValue(container, "organisation_name"),
    userProfile,
    userId: job.actorId,
    isAdmin: job.actorIsAdmin,
    modelName: aiConfig.models.branching,
    globalInstructions: await settingValue(container, "global_prompt"),
  });
};

const runDocumentGenerationJob = async (
  container: Container,
  job: DocumentGenerationJob,
  progress: DocumentGenerationProgress,
): Promise<Result<void>> => {
  const input = await loadJobInput(container, job);
  if (input.error) return input;

  if (job.stage === "document" && !isDocumentStageDone(input.data.fallbackMessages, job.messageId, job.attempts)) {
    await generateCompletedStepOutput(input.data);
  }
  await progress.recordStage("next_step");

  const current = await container.repos.sessionMessages.listBySession(job.sessionId);
  if (current.error) return current;
  if (!isNextStepOpened(current.data, job.messageId, job.newNodeId)) await openNextStep(input.data);

  void container.services.sessionEvents.publish(job.sessionId, { type: "session.updated" });
  return ok(undefined);
};

// A failed job leaves its document pending; failed offers Regenerate. A document
// that already completed (the next step was what failed) is left as it is.
const failDocument = async (container: Container, job: DocumentGenerationJob): Promise<void> => {
  const milestone = await container.repos.sessionMessages.findById(job.messageId);
  if (milestone.error || milestone.data?.documentStatus !== "pending") return;
  await container.repos.sessionMessages.updateDocumentStatus(job.messageId, "failed");
  void container.services.sessionEvents.publish(job.sessionId, { type: "session.updated" });
};

export const buildProcessDocumentGenerationJobs = (container: Container): ProcessDocumentGenerationJobs =>
  new ProcessDocumentGenerationJobs({
    queue: container.repos.documentGenerationJobs,
    run: (job, progress) => runDocumentGenerationJob(container, job, progress),
    failDocument: (job) => failDocument(container, job),
    now: () => new Date(),
  });

const logJobError = (container: Container, job: Pick<DocumentGenerationJob, "id" | "sessionId">, error: Error) =>
  container.services.errorLogger.log({
    level: "error",
    message: `Document generation job could not run: ${error.message}`,
    stack: error.stack ?? null,
    page: "lib/chat/document-generation-jobs",
    metadata: { jobId: job.id, sessionId: job.sessionId },
  });

// Starts a job Proceed has just queued, without holding Proceed's response.
export const startDocumentGenerationJob = (
  container: Container,
  job: Pick<DocumentGenerationJob, "id" | "sessionId">,
): void => {
  if (!startsJobsAfterResponse(container.env)) return;
  runInBackground(
    async () => {
      const ran = await buildProcessDocumentGenerationJobs(container).runNow(job.id);
      if (ran.error) await logJobError(container, job, new Error(ran.error.message));
    },
    (error) => void logJobError(container, job, error),
  );
};
