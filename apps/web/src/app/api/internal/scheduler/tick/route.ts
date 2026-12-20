import { FireDueSchedules, PollA2aTasks, ResumeStalledRuns } from "@wayfinder/application";
import { SystemClock } from "@wayfinder/adapters";
import { getContainer } from "@/lib/container";
import { ScheduledSessionFireHandler } from "@/lib/scheduler/scheduled-session-fire-handler";
import { kickUnattendedRun } from "@/lib/automation/unattended-runs";
import { buildPollDueWatches } from "@/lib/automation/event-watches";
import { applyAgentStepResult } from "@/lib/automation/agent-step-result";
import {
  DOCUMENT_GENERATION_JOBS_PER_TICK,
  buildProcessDocumentGenerationJobs,
} from "@/lib/chat/document-generation-jobs";

// An unattended run untouched this long on a step the driver runs alone has lost
// its hook (a callback, a crash); the sweep drives it on (ADR-065 §2).
const STALLED_RUN_AFTER_MS = 60_000;
const STALLED_RUNS_PER_TICK = 20;
const WATCHES_PER_TICK = 20;
const A2A_TASKS_PER_TICK = 20;

type Container = ReturnType<typeof getContainer>;

const logTickError = (container: Container, message: string, errorCode: string) =>
  container.services.errorLogger.log({
    level: "error",
    message,
    stack: null,
    page: "api/internal/scheduler/tick",
    metadata: { errorCode },
  });

// With the flag off nothing is claimed; watches keep their state and pick up
// where they left off when it is turned back on (ADR-063 §8).
const pollEventWatches = async (container: Container): Promise<void> => {
  const enabled = await container.useCases.isFeatureEnabled.execute("event_watch");
  if (enabled.error || !enabled.data) return;
  const polled = await buildPollDueWatches(container).execute({ limit: WATCHES_PER_TICK });
  if (polled.error) await logTickError(container, `Polling event watches failed: ${polled.error.message}`, polled.error.code);
};

// Agent steps wait on an A2A task; each tick asks after the waiting ones and
// applies those that finished (or ran past their wait limit). It runs even with
// no agents listed: a task whose agent was removed then fails instead of waiting forever.
const pollA2aTasks = async (container: Container): Promise<void> => {
  const polled = await new PollA2aTasks({
    source: container.repos.sessions,
    client: container.services.a2aTaskClient,
    apply: async (result) => {
      const outcome = await applyAgentStepResult(container, result);
      if ("error" in outcome) {
        await logTickError(container, `Applying an agent step's result failed: ${outcome.error}`, "A2A_APPLY_FAILED");
      }
    },
    now: () => new Date(),
  }).execute({ limit: A2A_TASKS_PER_TICK });
  if (polled.error) await logTickError(container, `Polling A2A tasks failed: ${polled.error.message}`, polled.error.code);
};

// Awaited, not kicked: on Lambda this request is the only thing keeping the run
// alive. Runs last, so a long generation never holds up the schedules above it.
const runDocumentGenerationJobs = async (container: Container): Promise<void> => {
  const processed = await buildProcessDocumentGenerationJobs(container).execute({
    limit: DOCUMENT_GENERATION_JOBS_PER_TICK,
  });
  if (processed.error) {
    await logTickError(container, `Running document generation jobs failed: ${processed.error.message}`, processed.error.code);
  }
};

// Internal endpoint driven by the API server's scheduler heartbeat. It claims
// due schedules, fires them (advancing the session + generating the next
// message), recurs/completes, and records each fire to the run log. It also
// sweeps stalled unattended runs, polls due event watches and agent steps' A2A
// tasks, and runs document generation jobs Proceed queued that a restart or a
// frozen Lambda left behind. Protected by a shared secret so only the heartbeat
// can trigger it.
export async function POST(req: Request): Promise<Response> {
  const container = getContainer();

  const secret = container.env.SCHEDULER_TICK_SECRET;
  if (!secret) {
    return new Response("Scheduler tick secret not configured", { status: 503 });
  }
  if (req.headers.get("x-scheduler-secret") !== secret) {
    return new Response("Unauthorized", { status: 401 });
  }

  const fireDueSchedules = new FireDueSchedules(
    container.repos.schedules,
    container.repos.scheduleRuns,
    new ScheduledSessionFireHandler(container),
    new SystemClock(),
    container.env.SCHEDULER_BATCH_SIZE,
  );

  const result = await fireDueSchedules.execute();
  if (result.error) {
    await container.services.errorLogger.log({
      level: "error",
      message: `Scheduler tick failed: ${result.error.message}`,
      stack: result.error.cause instanceof Error ? result.error.cause.stack ?? null : null,
      page: "api/internal/scheduler/tick",
      metadata: { errorCode: result.error.code },
    });
    return Response.json({ error: result.error.message }, { status: 500 });
  }

  const resumed = await new ResumeStalledRuns({
    runs: container.repos.unattendedRuns,
    resume: (input) => kickUnattendedRun(container, input),
    now: () => new Date(),
  }).execute({ staleAfterMs: STALLED_RUN_AFTER_MS, limit: STALLED_RUNS_PER_TICK });
  if (resumed.error) {
    await logTickError(container, `Resuming stalled unattended runs failed: ${resumed.error.message}`, resumed.error.code);
  }
  await pollEventWatches(container);
  await pollA2aTasks(container);
  await runDocumentGenerationJobs(container);

  return Response.json({ data: result.data });
}
