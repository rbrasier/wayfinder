# Agent steps (A2A) and automated-step result cards (v0.41.20)

## Approved change summary

Brings in the step-result-card and A2A agent-step change sets and finishes them.
Automated and MCP steps show a result card with what the step sent and what came
back; automated steps can hand their work to an A2A agent (protocol 1.0 or 0.3,
JSON-RPC) as well as to n8n or the mock. Every automated-step result now records
its outcome in the chat the same way, whichever path delivers it.

- **Result card**: tool (MCP) and automated steps show what was sent (labelled from
  the step's request fields) and what came back. A required input that resolves
  blank refuses the dispatch; auto and MCP steps count as complete once they
  record an output.
- **Agent steps**: executor `a2a` beside `n8n` and `mock`. Admins list agents by
  Agent Card URL (`A2A_AGENT_CARD_URLS`); the canvas offers them by card name with
  an optional wait limit (default 900 s). The step sends its instruction, inputs and
  expected response fields; a task reply is polled from the scheduler tick, applied
  when it finishes, and cancelled and failed past its wait limit.
- **Token handling**: `A2A_AUTH_TOKEN` is sent only to the origins of the listed
  cards; an endpoint on another origin is refused, a stored task's endpoint is
  re-checked on every poll, and no A2A request follows a redirect.
- **One outcome path**: `ApplyAutoNodeResult` records the outcome message for an
  auto step — the n8n callback, the A2A poll, the synchronous mock and unattended
  runs alike. The message carries the inputs sent (`stepRequest`), the fields
  returned as gathered context (so later conversational steps can read an n8n or
  agent result), and the outcome itself (`stepOutcome`). MCP steps keep their own
  message from the MCP worker, which now records `stepOutcome` too.
- **Card reads the recorded outcome**: the card and the chat feed read
  `stepOutcome`; messages written before this release fall back to their wording.
- **Versioned pending-execution writes**: recording a dispatch, rolling back a
  refused one and storing an agent's task all write against the session version
  they read and retry once (`updatePendingExecutions`, shared with
  `ApplyAutoNodeResult`); a rollback removes only its own entry. If an agent's task
  cannot be stored, the entry is removed and the dispatch reports the failure
  rather than waiting on a task nothing will poll.
- **Poll always runs**: with no agents listed, waiting tasks fail ("the agent is no
  longer one this install may call") instead of waiting forever.
- **Fair polling**: each still-waiting task records when it was last asked
  (`a2aTask.lastPolledAt`, a single-path `jsonb_set` that leaves `updated_at` and the
  session version alone); the poll takes the least recently asked first.

## Data

No migration. New keys in existing JSON: `app_sessions.pending_executions` entries
carry `request` and, for agent steps, `a2aTask`; auto-step config carries `agentId`
and `deadlineSeconds`; outcome messages' `ai_payload` carries `stepOutcome`.

## Tests

- `apply-auto-node-result.test.ts`: outcome message for completed and failed
  results, nothing for a stale result or an MCP step.
- `run-auto-node.test.ts`: versioned write with retry; rollback keeps an entry
  recorded meanwhile; storing the agent's task keeps it too; an unstorable task
  drops the entry and fails.
- `poll-a2a-tasks.test.ts`: still-waiting tasks are marked as polled.
- `drizzle-session-repository.test.ts`: the poll mark and the poll order SQL.
- `a2a.test.ts`: no request follows a redirect.
- `route.test.ts` (scheduler tick): polls with no agents listed.
- `auto-dispatch-message.test.ts`, `step-result.test.ts`, `agent-step-result.test.ts`,
  `execute-queued-mcp-calls.test.ts`.
- No e2e — covered at the application, adapter and route layers.

## Known limitations

- An agent task orphaned when its entry cannot be stored is not cancelled at the
  agent.
- An agent's returned fields reach later conversational steps' prompts as gathered
  context, as n8n results now do too.
- Agent answers are read without a size cap.

## Version

0.41.19 → **0.41.20** (PATCH on release/alpha-3: new executor and behaviour, no schema change).
`VERSION` and `package.json` match.
