# Stop finished and failed steps running again, and three lost values (v0.41.29)

- **Base**: `release/alpha-3`
- **Version**: PATCH 0.41.28 → 0.41.29
- **Source issue**: none. Found while building A2A agents for alpha-4 (#450).

## Root causes

All four are confirmed by a test that failed before the fix.

1. **A failed MCP or n8n step ran again.** `ApplyAutoNodeResult` cleared the pending
   entry of a step that failed in an unattended run and recorded nothing else. The
   stalled-run sweep looks for exactly that state, so it ran the step again about a
   minute later, for as long as it kept failing.
2. **A finished step at a branch ran again.** The same use case cleared the pending
   entry without parking the run. The sweep then ran the finished step again. When the
   result came back at once, the driver did it in a loop: 50 calls in one go.
3. **Picked trigger inputs were blank.** AI task, MCP and n8n steps did not pass the
   values that started the run when filling their inputs. A scheduled step that counts
   from a trigger input's date failed for the same reason.
4. **Copied flows lost picked values.** Import and duplicate gave steps new ids but did
   not update values picked from an earlier step, or the steps an email attaches. Those
   came out blank, or without the attachment.

## Rules, as now enforced

- When an MCP or n8n step fails in an unattended run, the run is marked failed, its
  owner is told, and nothing runs until someone retries it. In a chat, behaviour is as
  before: the person there sees the failure.
- When such a step finishes at a branch, the run waits for a person to choose. In an
  unattended run its owner is told.
- A late result for a step the run has already left changes neither.
- A trigger input picked on any step has the value that started the run.
- Import and duplicate keep picked values and email attachments pointing at the copied
  step. A reference to a step already deleted stays blank, and does not stop the copy.

## Fix

- `ApplyAutoNodeResult` records `runError` or `awaitingConfirmationNodeId` in the same
  write that clears the pending entry, and takes the incident notifier. Both the web
  and API containers pass it, because MCP results arrive in the API worker.
- `RunAiTaskNode`, `RunMcpNode`, `RunAutoNode` and `ScheduleNodeEvent` read the trigger inputs.
- `remapNodeReferences` covers `inputFieldValues`, `requestFieldValues`, `anchorSource`,
  `specSource` and `attachStepIds`.

## Not repaired

Flows already imported or duplicated keep their old step ids. Pick those values again
in the step's settings. A run already affected by 1 or 2 is caught the next time its step
finishes or fails.

## Database & migrations

None.

## Tests

- **Regression**: `apply-auto-node-result.test.ts`, `advance-unattended-run.test.ts`,
  `run-ai-task-node.test.ts`, `run-mcp-node.test.ts`, `run-auto-node.test.ts`,
  `schedule-node-event.test.ts`, `flow-import-rewrite.test.ts`.
- **E2E**: none — the regression tests are the guard.
