# Implementation Summary — A2A Agents on the AI Task

- **Version**: 0.41.32 (PATCH, at the requester's instruction; a new feature and schema change would normally be MINOR)
- **Phase**: [`a2a-agent-tasks.phase.md`](a2a-agent-tasks.phase.md)
- **ADR**: ADR-071
- **Issue**: rbrasier/wayfinder#450

## What was built

- **Register.** Admin → Agents: register, edit, test, disable and delete A2A agents,
  with a bearer token, OAuth client credentials or custom headers. Secrets are
  encrypted and never read back. Each agent is marked internal or external; new ones
  start as external.
- **Step.** An AI task has a *Who does this task* setting. With an agent, the author
  picks the inputs to send, a time limit and who to ask if it cannot finish.
- **Run.** Starting the step writes a `job_agent_tasks` row. It is worked at once and
  then on each scheduler tick: sent at most once, polled, timed out, or cancelled when
  the session has moved on. A valid answer is stored as received and the run continues.
- **Approval.** Before anything goes to an external agent, a card in the chat shows the
  whole request with *Approve and send* and *Don't send*. On by default, with a switch in
  the step's Advanced section. Who approved and when is on the task and in the audit log.
- **People.** The person needed is notified and answers in the chat, where a panel
  takes the composer's place: reply to a question, enter a result and check its
  fields, ask again, or stop the run. Where the author allowed it in Advanced, they can
  also continue without a result, giving a reason that is recorded. They get read access only while the task is open.
- **Record.** The result carries who supplied it, with the agent's class at the time.
  Every message sent and every action by a person is audited with the class.
- **MCP servers.** Servers marked external are now usable. The class is shown to
  authors and added to the audit entry. Only a disabled server is refused.
- **Export and import.** An agent travels as a named dependency, matched on import.
  The file format is version 2 only when a flow has one.

- **Switch.** Everything to do with agents is behind the `a2a_agents` flag, off by
  default, with no seeded row. While it is off the register is closed, authors cannot
  pick an agent, publishing refuses a flow that uses one, and Wayfinder contacts no
  agent. A run that reaches such a step, or is waiting at one, goes to the person named
  on the step, who can still finish it. A disabled or deleted agent is treated the same.

## Files

| Layer | Main files |
| ----- | ---------- |
| Domain | `entities/remote-agent.ts`, `agent-task.ts`, `agent-answer.ts`; `suppliedBy` on step output fields; ports for agents and tasks |
| Application | `use-cases/agent-task/*`, the agent register use cases, `services/find-callable-agent.ts` (the flag and agent check before every contact), `RunAiTaskNode`, the unattended run driver, the publish gate, export and import |
| Adapters | `a2a/*` (client, guarded fetch, auditing wrapper), repositories, secret store, retention |
| Web | `/admin/agents`, `routers/agent.ts`, `routers/agent-task.ts`, `lib/automation/agent-tasks.ts`, the AI task editor, `chat/agent-approval-card.tsx`, `chat/agent-task-panel.tsx` |

## Migrations

- `0065_a2a_agent_tasks.sql` adds `admin_agents` and `job_agent_tasks`.
- `0066_agent_task_approval.sql` adds two nullable columns to `job_agent_tasks`:
  `approved_by_user_id` and `approved_at`.

Both only add, so existing rows are untouched and no `data-impact` line is needed.

## Tests

Unit tests in domain, application and web; adapter tests against an A2A server built
with the SDK, on protocol 1.0 and 0.3. No e2e spec: nothing here
falls in the six groups of `docs/guides/e2e-test-policy.md`.

Also run by hand in a production build, against a protocol 1.0 JSON-RPC agent written
in Python without an SDK: register and test, a finished answer, a question and reply,
and a refusal followed by a result entered in the chat. Concurrent claims were checked
by hand against Postgres 16: 16 workers, 40 rounds, no task claimed twice.

## Known limitations

- Answers are noticed on the scheduler tick, so they can take up to about a minute.
- The claim query is checked automatically only as SQL text; there is no live-database
  test of it in the suite.
- MCP tool calls are not approved by a person, including calls to external servers.
- No streaming, push notifications or files.
- The hand test covered JSON-RPC on 1.0 only, on one machine and with a bearer token.
  It has not been tried against an agent another organisation runs.

## Changes from the approved plan

- The feature has its own flag, off by default. The plan had none.
- External agents and external MCP servers are allowed, as the requester asked at
  build time. The plan had internal agents only.
- A chat whose first step runs by itself now starts that step when the chat is
  created, without waiting for a first message.
- Approval before sending to an external agent, continuing without a result, and sending
  a step whose agent is unavailable to its reviewer were added at the requester's
  instruction after review of the comments on the issue. The Agents screen was
  rebuilt to match MCP Servers.
- Finished agent tasks follow the session messages retention window and do not have
  one of their own.
