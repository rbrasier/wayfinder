# Stale pending document — recover a generation lost after Proceed (v0.41.15)

## Approved change summary

Proceed now generates the completed step's document in the background (the same
change set makes Proceed answer before a proxy timeout). If the web process restarts
mid-generation, the document stays `pending` forever: the chat shows a spinner, keeps
polling, and offers no way out. A document pending for more than 15 minutes is now
reported as failed, which shows the existing regenerate action. A slow generation
that finishes after that still lands as complete.

- **Rule as meant:** a document either completes or fails and can be regenerated.
  **Today:** a lost generation stays `pending` with no end.
- **New rule:** when a document has been `pending` for more than 15 minutes since its
  status last changed, it is reported as `failed`. Regenerating resets the clock. Rows
  with no recorded change time (written before this release) keep today's behaviour.
- **Out of scope:** a durable job and retry for the post-Proceed side effects, and
  recovery of the next step's opener or of scheduled / auto / MCP / AI task / email
  dispatch lost in the same restart.

## Root cause

`confirmStep` hands `applyAdvanceSideEffects` to `runInBackground` and returns. The
milestone message is marked `pending` first; only the generation itself writes
`complete` or `failed`. That work lives in the process's memory alone, so a restart
leaves no one to settle the status, and `app_session_messages` recorded no time for
the status change, so nothing could tell a lost generation from a running one.

## Reproduction

1. Run a flow whose step has `outputType: "generate_document"` and a template.
2. Press Proceed on that step.
3. Restart the web process before the document lands.
4. The chat shows the document spinner indefinitely and polls without end.

## Fix applied

- `app_session_messages.document_status_changed_at` (`timestamptz`, nullable),
  migration `0064_document_status_changed_at.sql`. Additive and nullable: existing rows
  are untouched, so no `-- data-impact:` line is required.
- The session message repository stamps the column on every status write: create with
  a status, `updateDocument` (→ `complete`) and `updateDocumentStatus`.
- `effectiveDocumentStatus` (domain, `entities/document-status.ts`) reports a `pending`
  status older than `DOCUMENT_GENERATION_STALE_AFTER_MS` (15 minutes) as `failed`. The
  repository's row mapper (`toSessionMessage`) applies it on every read, so every path
  to the client — session load, delta fetch, SSE replay — agrees. The client stops
  polling once the status reads `failed`, as it already did for a real failure.
- The mapper converts the column to a `Date` itself: the raw-SQL reads (`db.execute`)
  bypass drizzle's column mapping, and its postgres-js driver leaves timestamps there
  as strings.
- Separate commit: `admin_system_settings` moved from `schema/wayfinder.ts` to
  `schema/admin.ts`. The file sat at 799 lines against the 800-line ceiling in
  `validate.sh`; drizzle-kit generates no migration for the move.

## Tests

- `packages/domain/src/entities/document-status.test.ts` (regression guard, failed
  before the fix): stale pending reads as failed; within the window stays pending; the
  window is 15 minutes; no change time stays pending; settled statuses are untouched.
- `packages/adapters/src/repositories/drizzle-session-message-repository.test.ts`: the
  row mapper applies the rule, including to a raw-SQL row whose timestamp is a string.
- No e2e — outside the six groups in `e2e-test-policy.md`; the unit tests are the guard.

## Known limitations

- A real generation taking longer than 15 minutes reads as failed while still running;
  regenerating then starts a second generation, and the last to finish wins.
- Recovery needs the user to press regenerate. A lost next-step opener or step dispatch
  is not recovered.

## Version

0.41.14 → **0.41.15** (PATCH on release/alpha-3: schema change). `VERSION` and `package.json` match.
