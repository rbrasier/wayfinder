# ADR-071 — A2A Agents Perform AI Tasks

- **Status**: Proposed (scoped by `a2a-agent-tasks.phase.md`)
- **Date**: 2026-12-28
- **Builds on**: ADR-020 (step outputs), ADR-049 (flow export), ADR-062 (MCP
  classification, credentials, audit), ADR-065 (AI task and run driver)
- **Amends**: ADR-065 §3 — an AI task may wait on something other than a review;
  ADR-062 §1 — `external-write` MCP servers are usable in flows

## Context

Teams publish their own agents over A2A and keep control of them. A flow needs to
call one as a step (issue #450). PR #438 did this as a third executor on the
Automated step; it was closed until the use case was clear.

An A2A task is not a tool call. It can run for hours, be refused, or stop to ask
a question. An A2A answer carries no standard confidence score.

## Decision

### 1. The agent is the AI task's performer, not one of its tools

```typescript
export type AiTaskPerformer =
  | { kind: "wayfinder" }
  | {
      kind: "agent";
      agentId: string | null;
      timeLimitMinutes: number;
      sendsWithoutApproval?: boolean; // absent: a person approves first (§2)
      allowsNoResult?: boolean; // absent: a result is always needed (§6)
    };
```

`AiTaskNodeConfig` gains `performer?: AiTaskPerformer`, read through
`aiTaskPerformerOf`; absent means `wayfinder`. `agentId` is null only after an
import could not match the agent. The time limit defaults to 60 minutes, with a
minimum of 1 and a maximum of 10,080 (7 days).

With an agent, `inputMode` must be `"selected"`. The confidence threshold, skills
and MCP tools do not apply and are hidden. The reviewer is still required.

| Alternative | Why not |
| ----------- | ------- |
| Agent as an AI task tool | Wayfinder's model would choose whether to call it, reword the answer and score its own confidence. Tools also run inside the task, so a long agent task would hold the turn lease |
| Executor on the Automated step (#438) | Built around an n8n webhook address, with no register of agents and no reviewer |
| Tool on the MCP step | One bounded call with arguments, not a task with states and questions |
| A new step type | Clean, but duplicates the AI task's instruction, inputs, outputs and reviewer. To an author, both are "have AI do this" |

### 2. Admins register agents, and the class is a marker

`admin_agents` mirrors `admin_mcp_servers`: encrypted write-only sign-in (bearer
token, custom headers, or OAuth client credentials) and a status.
Classification is `internal` or `external`. There is no `public-read`: a message
to an agent always carries case details.

Internal and external agents can both be used in a flow (decided by the requester
on 2026-12-28, replacing an earlier internal-only draft). The class is shown to
authors as an **External** badge and is recorded, as it stood at the time, on the
task row, the stored result (`suppliedBy`) and every audit row. New agents default
to `external`, so an unlabelled agent is marked as the riskier kind.

**Nothing goes to an external agent until a person approves it** (requested on
2026-12-31, after comments on issue #450). They see the whole request and choose
**Approve and send** or **Don't send**. The check is made in the worker just before
the first message, against the agent as it is then, so an agent marked external
while the task waited is covered. It is on unless the author turns it off in the
step's Advanced section. A reply needs no second approval, because a person types it
knowing it is sent, and a retry of an approved request carries the approval over. MCP
servers are not covered: a tool call is made by Wayfinder's model in the middle of a
turn, which needs its own design.

A **disabled** agent is refused at publish and again before **every** message,
because an admin may disable it while a task waits. A run that reaches the step of a
disabled, deleted or switched-off agent does not fail: the task is created and goes
straight to the reviewer, as it does when this happens mid-task.

The whole feature is behind the experimental flag **`a2a_agents`**, off by default
(ADR-022; decided by the requester on 2026-12-29). The same check that refuses a
disabled agent reads the flag first, so switching it off stops every message, poll,
retry and cancel at once. A task already open goes to its reviewer, whose actions
are not behind the flag, so no run is left stuck. Role scoping narrows who may
author with agents; a published flow calls its agent whoever runs it. If the flag
cannot be read, the task is left as it was and tried again.

The flag does not cover MCP servers, which have their own (`mcp`).

The same rule now applies to MCP servers. ADR-065's amendment already said
`external-write` servers are usable, but the code still enforced ADR-062 §1. The
code now follows ADR-065, and each MCP audit row records the server's class.

### 3. The call is stored, then worked by the scheduler tick

Reaching the step writes a `job_agent_tasks` row and a `pendingExecutions` entry
together, and the turn ends. `AdvanceAgentTasks` runs in the **web** scheduler
tick, where the run driver lives, and sends, polls, applies and continues.

The tick runs every 60 seconds by default, so starting a step and sending a reply
also run that one task at once, without waiting on it. The tick is the durable
fallback if that is lost.

The MCP worker in `apps/api` was rejected as the host: it cannot open the next
step, which needs the chat machinery in `apps/web`.

The `pendingExecutions` entry stays until the step ends, including while a person
is needed. The stalled-run sweep selects only sessions with none, so it cannot
pick the step up.

```
queued → sending → working → succeeded
   ↕                 ↕
needs_approval   needs_reply
any open state → needs_result → succeeded | retried | stopped
```

| A2A task state | Wayfinder |
| -------------- | --------- |
| submitted, working | `working`; poll again |
| input-required | `needs_reply` |
| completed | validate (§5) → `succeeded` or `needs_result` |
| failed, rejected, canceled, auth-required, unspecified | `needs_result` |

A direct message reply, with no task, is treated as completed. Each open
task is polled once per tick, and never within 5 seconds of its last poll. Time spent
waiting on a person does not count towards the time limit. On timeout, or if the
session is cancelled or rewound, Wayfinder asks the agent to cancel; a failure to
cancel is logged and changes nothing.

### 4. A message is sent at most once

- Rows are claimed with `FOR UPDATE SKIP LOCKED`.
- `sending` is committed before the request. A row found in `sending` past its
  timeout may or may not have been received, so it moves to `needs_result` rather
  than being sent again.
- The A2A `messageId` is stored on the row, so an agent can spot a repeat.
- `UNIQUE (session_id, node_id, attempt)` stops two starts creating one attempt
  twice.
- A failed poll is safe to repeat and is retried until the time limit.

A person occasionally checks a call that did succeed. That is cheaper than an
agent acting twice.

### 5. The answer is mapped without a model

The request carries a text part (instruction, picked inputs, expected fields) and
a data part with the same content as JSON. The answer is read in this order:

1. data parts in artifacts, then in the final message, matched on output field key;
2. a text part that is entirely one JSON object, matched the same way;
3. plain text, only when the step has exactly one text or narrative output field.

Values are stored as received. Strings are not trimmed; numbers and booleans take
their JSON form, except that a yes/no field takes `true` and `false` as Yes and No,
and a field that holds several values takes an array of strings. A missing required field, or a value that fails its field's
rules, moves the task to `needs_result` with the agent's text kept for the
reviewer. No model fills the gap, because the result would no longer be the
agent's.

A repeating group takes an array of objects matched on sub-field key. One invalid
item, or more items than the field's cap, sends the whole answer to `needs_result`.
`coerceGroupItems` is not used for this, because it silently drops and truncates.

Answers are capped at 200,000 characters, and an oversized one is a failure, not
a cut result. In later prompts the values are wrapped and labelled as data.

### 6. A person answers in the chat, through their own procedures

`job_agent_tasks.awaiting_user_id` names who is needed:

- **Approval or question, manual run**: the user the step was started for.
- **Approval or question, unattended run**: the step's reviewer.
- **Result**: the step's reviewer.

The reviewer is resolved as for an AI task, falling back to the run owner. No
approval row is raised: the person supplies something rather than deciding on it.
They are emailed under a new notification trigger, `agent_task_needs_person`, except
for an approval in a manual run, where they are already in the chat.

The composer posts to `agentTask.reply` or `agentTask.draftResult`, not the chat
stream route. That route now refuses any turn on an AI task or Email step, so a
message can never run as a conversation there.

- **Approve** and **Don't send** are a card in the chat, like a generated document's.
  Approving records who and when on the task. Not sending moves the task to
  `needs_result`.
- **Reply** is sent to the agent word for word under the same task.
- **Draft result** has Wayfinder's model read the typed text into the output
  fields. Nothing is stored as the result until the person confirms the fields,
  which they can edit first.
- **Continue without a result** stores empty fields with the person and their reason.
  Offered only when the author allowed it in the step's Advanced section.
- **Retry** closes the attempt and starts the next. **Stop** cancels the session.

Each procedure checks that the caller is `awaiting_user_id` on an open task. That
person, and whoever approved sending it, also get read access to the session while the
task is open. They get no
participant row, so the permission ends with the task.

### 7. Provenance and audit

`StepOutputField` gains:

```typescript
suppliedBy?:
  | {
      kind: "agent";
      agentId: string;
      agentName: string;
      classification: AgentClassification;
      taskId: string | null;
    }
  | { kind: "person"; userId: string; noResultReason?: string };
```

It is additive JSON, so no migration. The exchange lives on the task row and
backs the result card. An auditing client wrapper writes `agent.message.sent` for
every send, successful or not. The exchange holds
case details, so finished tasks are deleted on the "Session messages" retention
window and respect session legal holds. Open tasks are never swept.

Person actions write `agent.task.approved`, `agent.task.declined`, `agent.task.replied`,
`agent.task.result_entered`, `agent.task.continued_without_result` (with the reason),
`agent.task.retried` and `agent.task.stopped`.

### 8. Continuing the run

Success writes an assistant message linked to the step output, as an AI task does,
but with `confidence` null rather than an invented score. The chat calls a step
complete only at a confidence of 90 or more, so it must also count a step whose
latest agent task succeeded.

A finished step is continued through `AdvanceUnattendedRun`, in manual runs too,
as AI tasks already are. When the driver reaches a step whose latest attempt is
`succeeded` and not `consumed_at`, it treats the step as done, marks the attempt
consumed and follows the edge. A crash between storing the result and moving on is
therefore repaired on the next tick, which also lists succeeded and unconsumed
attempts, without calling the agent again. Several
outgoing edges park the run through `awaitingConfirmationNodeId`.

### 9. The official SDK, inside the adapter

`@a2a-js/sdk` (1.3.0 when written, Apache-2.0) is used in `packages/adapters`
only, over JSON-RPC and HTTP+JSON, with its 0.3 compatibility layer on. The domain
port `IRemoteAgentClient` exposes Wayfinder's own types.

Requests go through a guarded `fetch`: metadata addresses are always refused,
redirects are never followed, and time and size are capped. Private addresses are
allowed because internal agents live there. Sign-in details go only to the
registered address's origin, so an Agent Card that points elsewhere is refused.

### 10. Flow export

Agents export as a new dependency kind, `agent`, matched by name on import. No
match, or more than one, clears the reference and blocks publishing until an
author picks an agent. An archive is stamped format version 2 only when it holds
an agent, so other archives still open in older installs.

## Consequences

**Positive**

- Risk can change its agent without anyone editing the flow.
- One step covers "have AI do this", whoever does it.
- The turn lease is never held for an agent.
- One rule for outside systems: admins class them, authors see it, audit records it.

**Negative**

- Case details can leave the organisation when an author picks an external agent or
  MCP server. For an agent a person approves it each time, unless the author turned
  that off. For an MCP server the badge and audit row make it visible, and nothing
  prevents it except not registering the server, or disabling it.
- An AI task now has three reasons to wait: a review, an agent, or a person
  helping an agent. The chat and run status must tell them apart.
- An answer is noticed on the next tick, so up to a minute late by default. Installs
  that need it sooner set `SCHEDULER_TICK_MS`.
- An agent that returns only prose to a step with several output fields always
  ends with the reviewer. The agent's owner, or a narrower step, has to fix that.
