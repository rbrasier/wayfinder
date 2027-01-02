# PRD — A2A Agents as an Option on the AI Task

- **Status**: Draft — awaiting `/doc-review`
- **Date**: 2026-12-28
- **Author**: rbrasier
- **Originator**: johntooth
- **Target version**: 0.41.32 (bump: PATCH, at the requester's instruction)
- **Base branch**: `main`
- **Issue**: rbrasier/wayfinder#450
- **Phase doc**: `docs/development/implemented/alpha-3/v0.41.32/a2a-agent-tasks.phase.md`
- **ADR**: ADR-071

## 1. Problem

Teams are building their own AI agents and publishing them over A2A
(Agent2Agent). In an underwriting flow, Wayfinder can run the internal checks
and call data services, but it cannot hand the fraud check to the agent the risk
area owns. The only route is to wrap the agent in an n8n workflow, which leaves
no register of approved agents and no answer kept as the agent's own.

## 2. Users / Personas

- **Administrator** — decides which agents flows may call, and holds their
  sign-in details.
- **Flow author (Power User)** — picks an agent for a step, chooses what it is
  sent and which fields must come back.
- **Operator** (for example an underwriter) — runs the flow, and answers if the
  agent asks a question.
- **Reviewer** — supplies the result when the agent cannot.
- **Agent owner** (for example the risk area) — builds and changes the agent
  without touching Wayfinder.

## 3. Goals

- An author can set an AI task to be done by a registered agent, with no code.
- The chosen agent is always called, and its answer is stored as returned, not
  reworded or rescored by Wayfinder's model.
- A task may take from seconds to days without holding a chat turn open.
- When an agent asks a question or fails, a named person deals with it in the
  same chat.
- A reviewer can see what was sent, what came back, when, and who or what
  supplied the result.
- Internal and external agents can both be used. The class is a marker: authors
  see it when they pick an agent, and the task, the result and every audit entry
  record it.

## 4. Non-goals

- Limiting which fields an external agent may receive.
- Asking for approval before an MCP tool call.
- Agents as tools inside a conversational step or an AI task.
- Wayfinder acting as an A2A agent for others to call.
- Exchanging files with an agent, the gRPC transport, streaming, or agents
  calling Wayfinder back.
- Choosing a branch automatically after the step.
- Fixing how existing MCP and n8n steps behave after a failure or at a branch.

## 5. Key entities

| Entity | Lives in | New / existing | Notes |
| ------ | -------- | -------------- | ----- |
| `Agent` | `packages/domain/src/entities/agent.ts` | new | Admin-registered agent; secrets never on the entity |
| `AgentTask` | `packages/domain/src/entities/agent-task.ts` | new | One attempt at one step: state, deadline, exchange, result |
| `AiTaskNodeConfig` | `packages/domain/src/entities/flow-node.ts` | existing | Gains `performer`; absent means Wayfinder's AI |
| `StepOutputField` | `packages/domain/src/entities/session-step-output.ts` | existing | Gains optional `suppliedBy` |

## 6. User stories

1. As an administrator, I can register an agent by its address, check it
   responds, class it as internal or external and disable it, so that only
   approved agents are used.
2. As a flow author, I can choose an agent for an AI task and pick the inputs it
   receives, so that nothing else about the case is shared.
3. As an operator, I can answer an agent's question in the chat, so that its work
   carries on.
4. As a reviewer, I can type the result in the chat when the agent fails, check
   the fields and confirm them, so that the run is not stuck.
5. As a reviewer, I can retry the agent or stop the run instead.
6. As an auditor, I can tell an agent's result from a person's.
7. As an operator or reviewer, I can see exactly what an external agent would be sent
   and stop it, so that case details never leave unseen.
8. As a reviewer, I can carry on without a result when the author allows it, giving my
   reason.

## 7. Pages / surfaces affected

- `/admin/agents` — new: list, add, edit, test and disable.
- `/flows/[id]/config` — AI task editor: who does the task, agent picker, time
  limit.
- `/chats/[sessionId]` — waiting state, question and reply, result entry and
  confirmation, result card.
- `POST /api/internal/scheduler/tick` (web) — sends, checks and finishes agent
  tasks.
- tRPC: `agent.*` (admin and author list) and `agentTask.*` (person actions) —
  added.

## 8. Database changes

| Table | Change | Prefix valid? |
| ----- | ------ | ------------- |
| `admin_agents` | NEW | yes (`admin_`) |
| `job_agent_tasks` | NEW | yes (`job_`) |

New members of existing JSON columns (`performer`, `suppliedBy`) need no
migration.

## 9. Architectural decisions

- Introduces **ADR-071**.
- Builds on ADR-062 (classification, encrypted sign-in, audit), ADR-065 (AI task,
  reviewer, run driver), ADR-049 (flow export) and ADR-020 (step outputs).

## 10. Acceptance criteria

- [ ] An AI task saved before this release runs exactly as it did.
- [ ] An agent step whose agent completes with every required field filled and
      valid stores those values unchanged, with `suppliedBy.kind = "agent"`, and
      the run moves on. No model call is made for the result.
- [ ] The message sent holds only the instruction, the picked inputs and the
      expected output fields. An agent step cannot be saved with "everything the
      run knows".
- [ ] On a new or upgraded install agents are off until an admin turns on
      `a2a_agents`. While off, nothing about agents is offered to admins or authors
      and no agent is contacted.
- [ ] Switching `a2a_agents` off while a task waits sends the step to its reviewer,
      who can still enter the result or stop the run.
- [ ] Publishing is refused for a flow that names a disabled or missing agent, or
      any agent while `a2a_agents` is off.
- [ ] An external agent can be picked, published and called. The author sees an
      External badge, and the task, the stored result and the audit row all say it
      was external at the time.
- [ ] Nothing is sent to an external agent until the operator (or the reviewer in an
      unattended run) approves it in the chat, having seen the instruction, inputs and
      fields. The approver and time are recorded. "Don't send" sends nothing and asks
      the reviewer for the result. Approval is on unless the author turns it off.
- [ ] Continuing without a result is offered only where the author allowed it, needs a
      reason, and records the person and the reason.
- [ ] A run that reaches the step of a disabled, deleted or switched-off agent waits
      for the reviewer instead of failing.
- [ ] An MCP server classed `external-write` can be picked and run in a flow, with
      the same badge and its class on the audit row.
- [ ] An agent disabled while a task waits is sent
      nothing further, and the step goes to its reviewer.
- [ ] When the agent asks a question, the named person's reply reaches it word
      for word, under the same agent task.
- [ ] In a manual run the operator is asked; in an unattended run the reviewer
      is asked and notified.
- [ ] A failed, refused, cancelled or timed-out task, or a completed one with a
      required field missing or invalid, waits for the reviewer.
- [ ] A reviewer's typed result is stored only after they confirm the fields, with
      `suppliedBy.kind = "person"` and their user ID.
- [ ] Nobody but the named person can reply or enter a result. A reviewer who is
      not a participant gains no other ability to send in that chat.
- [ ] Retry starts a new attempt; stop cancels the session. Both are audited.
- [ ] Two overlapping scheduler ticks send a task's message once. If Wayfinder
      stops mid-send, the message is not sent again and a person is asked.
- [ ] A failed agent step in an unattended run is never re-sent by the stalled-run
      sweep.
- [ ] At a branch after the step, the run waits for a person to choose the path.
- [ ] A request to a cloud metadata address, or one answered with a redirect, is
      refused.
- [ ] A finished agent step shows as complete in the chat, with no confidence score
      shown.
- [ ] An answer for a repeating group is stored item by item. If any item is
      invalid, or there are more than the field allows, the whole answer goes to
      the reviewer and no item is dropped.
- [ ] If Wayfinder stops after storing an answer but before moving on, the next
      tick moves the run on without calling the agent again.
- [ ] Finished agent tasks older than the "Session messages" retention setting are
      deleted, except under a legal hold. Open tasks are never deleted by it.
- [ ] Every message sent to an agent has a `core_audit_log` row.
- [ ] No agent secret appears in an API response, log line or audit row.

## 11. Out of scope / future work

- Approval before external MCP tool calls.
- Per-agent limits on which fields an external agent may receive.
- Agents as tools in conversational steps and AI tasks.
- Push updates from agents, file exchange and gRPC.
- Handing a waiting question or result to a different person.
- Rule-based branching on a field's value (for example fraud score over 80).

## 12. Risks / open questions

- **Reviewer access.** Approvers can only read a chat today. The new permission
  is limited to the open agent task's named person (ADR-071 §6).
- **Duplicate work.** A repeated call could cost money or act twice. ADR-071 §4
  prefers asking a person over sending again.
- **Untrusted text.** An agent's answer reaches later AI steps. It is size-capped
  and labelled as data.
- **Protocol range.** A2A 1.0 is the target and 0.3 is accepted through the
  SDK's compatibility layer. Real agents may vary in how they return data, so
  the build needs a check against at least one non-SDK agent.
- **Test runs.** As with MCP and n8n steps today, a flow test run calls the real
  agent. The editor says so.
