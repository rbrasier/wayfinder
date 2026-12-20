# Durable document generation after Proceed (v0.41.18)

## Approved change summary

Proceed stops relying on in-process work that disappears on a restart. Pressing
Proceed records a durable job for the completed step's follow-up work (generate the
document, then open the next step) and starts it straight away, as today. If the
process dies, the next scheduler tick (the api heartbeat on containers, EventBridge on
Lambda) picks the job up and runs it again; after 3 failed attempts the document is
marked failed, which offers Regenerate. This replaces the
`document_status_changed_at` column and its 15-minute stale-on-read check from the
same change set. The keep-alive, 16k output budget and 409-at-approval fixes are
unchanged.

### Goal

- A document generated after Proceed survives a restart, a crash or a Lambda freeze:
  the work is retried rather than reported failed.
- Same behaviour on every deployment target, through the scheduler tick they already run.
- Documents stuck on "generating" today become failed, so Regenerate appears.

### Business rules changing

- When Proceed advances a step, a job row is written for that milestone message before
  Proceed answers (at most one per message), then the job starts in the background. On
  Lambda, which freezes once a response is sent, the job is left for the next tick.
- When the scheduler tick runs, it claims a pending job, or a running job whose claim is
  older than 15 minutes, with `FOR UPDATE SKIP LOCKED`, and runs it.
- A retried job skips stages already done: no regeneration of a document already
  complete, and no second opener when the next step already has a message.
- When a job fails its 3rd attempt (or its 3rd claim goes stale), the job and the
  milestone's document are marked failed, with the error recorded.
- Removed: "pending for more than 15 minutes reads as failed".

### Database & migration impact

- New `job_document_generations` table (`job_` prefix, snake_case, `id`,
  `created_at`, `updated_at`), shaped like `job_mcp_calls`.
- Replaces the unmerged migration `0064` rather than stacking on it, so
  `document_status_changed_at` never reaches a database.
- The migration marks existing `pending` documents `failed`, declared
  `-- data-impact: preserved — …`.

### Risks

- Lambda's web function times out at 300 s; a generation longer than that cannot finish
  on a tick and fails after 3 attempts.
- The session advance and the job insert are separate writes; a crash exactly between
  them advances the session with no job (Regenerate still works).
- A crash mid-dispatch of an automated / MCP / scheduled next step could dispatch it
  twice on retry; the stage guard narrows but does not close this.
- Deployments without `SCHEDULER_TICK_SECRET` get no recovery; the immediate run
  behaves as today.

### Out of scope

- Regenerate stays synchronous; the streaming auto-advance path keeps running inline;
  `applyAdvanceSideEffects` stays in `apps/web`; no new `job_registry` entry (the
  scheduler worker's health covers the tick).

### Deviations

- The job runs inside the web app's scheduler tick, which the api heartbeat drives,
  rather than in an `apps/api` worker: the AI turn machinery lives only in the web app
  (`http-tick-firer.ts`). No new Lambda handler is needed.
- The job is written straight after the advance, not in its transaction.
- Updates #433's branch in place rather than a new `enhance/…` branch.

## Design

| Layer | Piece |
|---|---|
| domain | `DocumentGenerationJob` entity (status, stage, attempts), `DOCUMENT_GENERATION_MAX_ATTEMPTS = 3`, `DOCUMENT_GENERATION_LEASE_MS = 15 min`; `IDocumentGenerationJobQueue` port |
| application | `ProcessDocumentGenerationJobs`: fails exhausted stale claims, claims due jobs, runs each through an injected runner, then marks it succeeded, re-queues it, or fails it and its document |
| adapters | `job_document_generations` schema + generated migration; `DrizzleDocumentGenerationJobQueue` (atomic SKIP LOCKED claim) |
| apps/web | `confirmStep` enqueues and kicks; a runner rebuilds the inputs from the session (`getSession`), runs the document stage then the next-step stage, recording the stage between; the scheduler tick drains the queue |

## Acceptance criteria

- Proceed on a document step writes one `job_document_generations` row for the
  milestone message.
- A job claimed by one tick is not claimed by a concurrent one.
- A job whose run fails is re-queued until its 3rd attempt, then it and the
  document are `failed`.
- A running job whose claim is older than 15 minutes is claimed again, or failed if it
  has used its 3 attempts.
- A retried job whose document is already complete does not regenerate it.
- No code reads or writes `document_status_changed_at`.

## Version

PATCH, stays at 0.41.18 on `release/alpha-3` (release branches take PATCH bumps only).

## Implementation summary

Replaces the first cut of this change set, which stamped
`app_session_messages.document_status_changed_at` and read a document pending for
more than 15 minutes as failed. That column never shipped: its unmerged migration
`0064` is replaced by this one.

### What was built

- **domain:** `DocumentGenerationJob` entity, `DOCUMENT_GENERATION_MAX_ATTEMPTS` (3),
  `DOCUMENT_GENERATION_LEASE_MS` (15 min), `documentGenerationLeaseCutoff`,
  `outcomeOfFailedDocumentGeneration`; `IDocumentGenerationJobQueue` port.
- **application:** `ProcessDocumentGenerationJobs`. `runNow(jobId)` claims and runs
  one job straight after Proceed. `execute({ limit })` is the tick's sweep: it fails
  exhausted stale claims (and their documents), claims due jobs and runs them one at
  a time. A run that fails or throws is re-queued until its 3rd attempt, then failed.
- **adapters:** `job_document_generations` (`job.ts`), migration
  `0064_durable_document_generation_jobs.sql`, `DrizzleDocumentGenerationJobQueue`
  (atomic `FOR UPDATE SKIP LOCKED` claims; enqueue is idempotent per message).
- **apps/web:**
  - `applyAdvanceSideEffects` is split into `generateCompletedStepOutput` and
    `openNextStep`; the streaming auto-advance path still calls both inline.
  - `confirmStep` marks a document step's milestone pending, enqueues the job and
    starts it (`startDocumentGenerationJob`), except on Lambda
    (`AWS_LAMBDA_FUNCTION_NAME` set), where the next tick runs it. If the enqueue
    fails, the document is marked failed and the error logged.
  - `document-generation-jobs.ts` rebuilds the inputs from the database
    (`getSession`, the operator's profile, prompt settings), runs the document stage,
    records `next_step`, then opens the next step unless a message for it already
    follows the milestone. `document-generation-job-stages.ts` holds those decisions.
  - The scheduler tick (`/api/internal/scheduler/tick`) awaits one job per tick,
    after schedules, stalled runs and event watches.

### Behaviour worth knowing

- Retries cover runs that were lost (restart, crash, Lambda freeze or timeout) or
  that threw. A generation that fails cleanly already writes `failed` itself and
  offers Regenerate at once, as before; the job then counts as succeeded.
- A failed job only marks its document failed while it is still `pending`, so a
  job that failed opening the next step leaves a completed document alone.

### Removed

- `document_status_changed_at`, `effectiveDocumentStatus`, `document-status.ts` and
  their tests; `confirmStep`'s in-process `runInBackground` of the side effects.

### Tests

- `document-generation-job.test.ts` (domain), `process-document-generation-jobs.test.ts`
  (application), `drizzle-document-generation-job-queue.test.ts` (claim SQL shape and
  row mapping), `document-generation-job-stages.test.ts` (web stage decisions),
  `tick/route.test.ts` (tick runs one job; a failed sweep is logged, not a failed tick).
- The queue was also exercised against a live Postgres during the build (enqueue
  idempotency, exclusive concurrent claims, re-queue, stale reclaim, exhaustion).
- **E2E:** none. The behaviour is a background job, outside the six e2e-policy
  groups; covered at the application and adapter layers.

### Known limitations

- On Lambda the web function times out at 300 s, so a generation longer than that
  cannot finish on a tick and fails after 3 attempts.
- The session advance and the job insert are separate writes.
- A crash mid-dispatch of an automated / MCP / scheduled next step can dispatch it
  again on retry; the stage record narrows this to a run that died inside the
  dispatch itself.
- Without `SCHEDULER_TICK_SECRET` nothing sweeps the queue; the immediate run
  behaves as before.

### Version

PATCH, 0.41.18 (unchanged; this replaces part of the same unmerged change set).
