# Phase — A2A Agents as an Option on the AI Task

- **Status**: Implemented. Reviewed 2026-12-28; the requester then approved with one
  change: external agents and external MCP servers are allowed, and the class is
  kept as a recorded marker
- **Target version**: **0.41.32** (PATCH, at the requester's instruction; a new feature and schema change would normally be MINOR)
- **Base branch**: built on `main`, then retargeted to `release/alpha-3` at the
  requester's instruction. Implemented docs go to
  `docs/development/implemented/alpha-3/v0.41.32/`.
- **PRD**: `docs/development/prd/a2a-agent-tasks.prd.md`
- **ADR**: `docs/development/adr/071-a2a-agents-perform-ai-tasks.adr.md`
- **Issue**: rbrasier/wayfinder#450 (originator: johntooth)
- **Replaces**: PR #438 (closed, not merged)

## 1. Approved change summary

> Approved by the requester on 2026-12-28.

An AI task gets a new setting, **Who does this task: Wayfinder's AI or an agent**.
When the author picks an agent, Wayfinder always calls it, waits in the
background and stores its answer as returned. If the agent asks a question, a
person answers in the chat. If it fails, the reviewer enters the result in that
same chat. Admins control which agents exist and mark each as internal or external.
Existing AI tasks don't change.

**Business rules**

- **Data sent.** Only the instruction, the inputs the author picked and the
  expected output fields. "Everything the run knows" isn't available for agents.
- **Allowed agents.** Internal and external agents can both be used, and external
  MCP servers too. The class is shown to authors and recorded on the task, the
  result and every audit row. A disabled agent is refused at publish, when the step
  starts and before every message.
- **Accepted answers.** An answer with every required field filled is stored
  unchanged and the run moves on. The confidence threshold doesn't apply.
- **Agent asks a question.** The run waits. The operator's chat reply goes to the
  agent word for word. In unattended runs, the reviewer answers.
- **Failure, refusal, timeout or missing fields.** The reviewer types the result
  in the chat, and Wayfinder fills in the fields for them to confirm. It is
  recorded as the reviewer's. They can also retry or stop the run.

**UI.** An admin Agents page; the new setting, agent picker and time limit
(1 hour by default, 7 days at most) in the AI task editor; a waiting state, a
composer open only to the person needed, and a result card in the chat.

**Out of scope.** Field limits for external agents, agents as tools, Wayfinder as an agent, files,
gRPC, push updates, automatic branching, and the existing MCP and n8n repeat and
branch problems.

## 2. Architecture

Complies with ADR-001. `@a2a-js/sdk` is a dependency of `packages/adapters` only.
Every port returns a `Result`. Test files are written before implementation files.

The feature is behind its own flag, `a2a_agents`, off by default (added at the
requester's instruction after the build; ADR-071 §2). `ai_task_node` is still needed
too. Disabling one agent stops that agent; the flag stops all of them.

## 3. Database

One generated migration (`drizzle-kit generate`) that only creates tables. Declare
uniqueness with Drizzle's `unique()`, which is emitted inside `CREATE TABLE`; a
`uniqueIndex()` would need a `-- data-impact:` declaration.

**`admin_agents`** — `id`, `label`, `card_url`, `description`, `classification`
(`internal | external`, default `external`), `status` (`active | disabled`),
`request_timeout_ms`, `credential_ciphertext`, `custom_headers_ciphertext`, the
`oauth_*` columns as on `admin_mcp_servers`, `created_by_user_id`, `created_at`,
`updated_at`.

New agents default to `external`, so an unlabelled agent is marked as the riskier
kind.

**`job_agent_tasks`**

| Column | Notes |
| ------ | ----- |
| `id`, `created_at`, `updated_at` | standard |
| `session_id` | FK, cascade |
| `flow_id`, `node_id` | uuid |
| `agent_id` | FK `admin_agents`, `ON DELETE SET NULL`; `agent_name` and `agent_classification` keep the label and class at the start |
| `attempt` | integer from 1 |
| `correlation_id` | key of the `pendingExecutions` entry |
| `state` | `queued`, `sending`, `working`, `needs_approval`, `needs_reply`, `needs_result`, `succeeded`, `retried`, `stopped` |
| `request` | jsonb: instruction, inputs, output fields |
| `outbound_message_id`, `remote_task_id`, `remote_context_id` | text |
| `exchange` | jsonb: messages each way, with time and sender |
| `draft_result` | jsonb, null until a person types one |
| `failure_reason` | text |
| `actor_id`, `awaiting_user_id` | FK `core_users`, `ON DELETE SET NULL` |
| `deadline_at`, `waiting_since`, `last_polled_at`, `claimed_at`, `finished_at`, `consumed_at` | timestamptz |

Added after the build, by migration 0066: `approved_by_user_id` and `approved_at`, both
null until a person approves sending to an external agent.

`UNIQUE (session_id, node_id, attempt)`; plain index on `(state, last_polled_at)`.

An agent named by an open task cannot be deleted, only disabled. If
`awaiting_user_id` becomes null, the run owner is used.

## 4. Work breakdown

### A. Register

| # | Work |
| - | ---- |
| A1 | Domain: `entities/remote-agent.ts` (types, validation) and ports `IRemoteAgentRepository`, `IRemoteAgentSecretStore`, `IRemoteAgentClient`. Reuse the MCP header and OAuth validation by moving it to a shared module rather than copying it |
| A2 | Migration for both tables; repositories and secret store |
| A3 | Adapter `packages/adapters/src/a2a/`: SDK client, guarded fetch (reuse `isMetadataAddress`), state mapping, answer reading, auditing wrapper. Generalise the OAuth token source for both callers |
| A4 | Application: register, update, enable or disable, delete, test and list agents |
| A5 | Web: `agent` router (admin procedures, plus an author list of usable agents), `/admin/agents`, sidebar item |

### A0. MCP servers

Lift the `external-write` refusal everywhere it is enforced (directory, step tools,
MCP step, queued calls, import) and delete `isFlowUsableClassification`. Badge the
server in both author pickers and add `dataClassification` to the audit row.

### B. Step

| # | Work |
| - | ---- |
| B1 | Domain: `AiTaskPerformer`, `aiTaskPerformerOf`, extended `validateAiTaskNodeConfig`; `entities/agent-task.ts` with the state machine and deadline arithmetic as pure functions |
| B2 | Domain: `suppliedBy` on `StepOutputField`; pure mapping and validation of an answer against the output fields, including repeating groups (no dropping or truncating) |
| B3 | Application: move reviewer resolution out of `RunAiTaskNode` into a service both paths use |
| B4 | Application: `StartAgentTask`, called by `RunAiTaskNode` for an agent performer. Writes the task and pending entry in one transaction (add `agentTasks` to `TransactionalRepositories`). Returns a new `waiting_on_agent` outcome, or `accepted` for a succeeded, unconsumed attempt |
| B5 | Application: `AdvanceAgentTasks` — claim, send, poll, apply, time out, cancel, fail stuck sends, and continue runs whose attempt is `succeeded` but not consumed |
| B6 | Driver: map `waiting_on_agent` to waiting; mark the attempt consumed when leaving the step |
| B7 | Publish gate for disabled or missing agents; server guard on saving a step |
| B8 | Web: call `AdvanceAgentTasks` from the scheduler tick, awaited; run one task at once after a start or reply |
| B9 | Web: AI task editor — performer, agent picker, time limit; hide threshold, skills, MCP tools and "everything the run knows"; note that test runs call the real agent |

### C. People

| # | Work |
| - | ---- |
| C1 | Application: `ReplyToAgent`, `DraftAgentResult`, `ConfirmAgentResult`, `RetryAgentTask`, `StopAgentTask`, each checking the named person |
| C2 | Read access for the named person in every place that computes `isApprover` for viewing (session router, events route, `lib/session-access.ts`) |
| C3 | `turnRefusalForNode` refuses AI task and Email steps |
| C4 | `agent_task_needs_person` notification; `deriveRunStatus` reports `waiting_on_person` for `needs_reply` and `needs_result` |
| C5 | Web: `agentTask` router; waiting state, composer routing, field confirmation, retry and stop, result card |
| C6 | Web: count a succeeded agent task as step completion in the step rail and `milestone-state.ts`; no confidence bar when confidence is null |
| C7 | Retention: sweep finished `job_agent_tasks` rows on the session-messages window, by `finished_at`, excluding held sessions and open tasks |

### D. Portability and docs

| # | Work |
| - | ---- |
| D1 | `agent` export dependency, import match and rewrite, format version 2 only when present |
| D2 | `docs/features.md` and an author and admin guide, including the message shape an agent should return |
| D3 | `VERSION` and `package.json` to 0.41.32 |

Ship A to D together. A alone does nothing for users, and B without C could leave
a run with nobody able to finish it.

## 5. Tests

| Layer | Covers |
| ----- | ------ |
| Domain | State machine, deadline pausing, performer defaults, answer mapping (data part, JSON text, single text field, repeating groups, missing and invalid fields), run status |
| Application | Every PRD §10 rule on starting, sending, polling and person actions; disabled mid-wait; crash during send; crash after success; cancelled and rewound sessions; fork parks |
| Adapters | Fixture A2A server built with the SDK, for 1.0 and 0.3: success, question and reply, refusal, auth required, oversized answer, redirect, metadata address, card pointing at another origin. Repository tests for concurrent claims, and retention of finished, open and held tasks |
| Web | Tick route, `agentTask` authorisation, stream route refusal, editor model, composer states, result card, completion without confidence |

No Playwright spec: nothing here falls in the six groups of
`docs/guides/e2e-test-policy.md`.

Before release, test by hand against one agent not built with the JavaScript SDK.

## 6. Risks

| Risk | Handling |
| ---- | -------- |
| Reviewer gains too much access | Checked per procedure against the open task; no participant row |
| Same task sent twice | Send at most once (ADR-071 §4); `pendingExecutions` keeps the sweep away |
| Session changes under a waiting task | Versioned session writes, as `ApplyAutoNodeResult` does; tick cancels tasks whose session moved on |
| Hostile or careless agent text | Size cap, rendered as text, labelled as data in prompts |
| Slow agents delaying the tick | Bounded batch and per-request timeout; runs after schedules and before document generation |

## 7. Acceptance criteria

PRD §10, plus `./validate.sh` green.

## 8. Related defects, not in this phase

Found by reading the code while planning; not reproduced. Each needs a `/bugfix`:

1. When an MCP or n8n step fails in an unattended run, its pending entry is cleared
   but no `runError` is set, so the stalled-run sweep can run the step again.
2. When such a step succeeds at a branch, the pending entry is cleared without
   parking the run, so the sweep can run it again.
3. `RunAiTaskNode` does not pass the trigger inputs when it resolves picked inputs, so
   a trigger input picked on an AI task reaches Wayfinder's own AI blank. The agent
   path passes them.
4. Importing or duplicating a flow does not update the step ids inside
   `inputFieldValues`, so a picked input from an earlier step still names the old step.
