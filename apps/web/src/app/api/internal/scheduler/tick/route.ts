import { FireDueSchedules, ResumeStalledRuns } from "@wayfinder/application";
import { SystemClock } from "@wayfinder/adapters";
import { getContainer } from "@/lib/container";
import { ScheduledSessionFireHandler } from "@/lib/scheduler/scheduled-session-fire-handler";
import { kickUnattendedRun } from "@/lib/automation/unattended-runs";
import { buildAdvanceAgentTasks } from "@/lib/automation/agent-tasks";
import { buildPollDueWatches } from "@/lib/automation/event-watches";
import {
  DOCUMENT_GENERATION_JOBS_PER_TICK,
  buildProcessDocumentGenerationJobs,
} from "@/lib/chat/document-generation-jobs";

// An unattended run untouched this long on a step the driver runs alone has lost
// its hook (a callback, a crash); the sweep drives it on (ADR-065 §2).
const STALLED_RUN_AFTER_MS = 60_000;
const STALLED_RUNS_PER_TICK = 20;
const WATCHES_PER_TICK = 20;
const AGENT_TASKS_PER_TICK = 20;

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

// Sends, polls and finishes tasks handed to registered agents (ADR-071 §3). Awaited
// for the reason below; each request to an agent has its own time limit.
const advanceAgentTasks = async (container: Container): Promise<void> => {
  const worked = await buildAdvanceAgentTasks(container).execute({ limit: AGENT_TASKS_PER_TICK });
  if (worked.error) await logTickError(container, `Working agent tasks failed: ${worked.error.message}`, worked.error.code);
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
// sweeps stalled unattended runs, polls due event watches, works tasks
// handed to registered agents, and runs document generation jobs Proceed queued that a restart or a frozen Lambda left behind. Protected by
// a shared secret so only the heartbeat can trigger it.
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
  await advanceAgentTasks(container);
  await runDocumentGenerationJobs(container);

  return Response.json({ data: result.data });
}
