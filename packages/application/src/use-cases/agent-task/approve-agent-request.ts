import { deadlineAfterWait, err, ok, type AgentTask, type IAuditLogger, type Result } from "@wayfinder/domain";
import { askPerson, type AskPersonDependencies } from "./ask-person";
import {
  agentTaskAuditMetadata,
  ALREADY_DEALT_WITH,
  loadTaskForPerson,
  type PersonAgentTaskDependencies,
  type PersonAgentTaskInput,
} from "./person-agent-task";

export interface ApproveAgentRequestDependencies extends PersonAgentTaskDependencies {
  auditLogger: IAuditLogger;
  now: () => Date;
}

// A person agrees to the request going to an external agent (ADR-071 §6). Queues it;
// the worker sends it.
export class ApproveAgentRequest {
  constructor(private readonly dependencies: ApproveAgentRequestDependencies) {}

  async execute(input: PersonAgentTaskInput): Promise<Result<AgentTask>> {
    const loaded = await loadTaskForPerson(this.dependencies, input, ["needs_approval"]);
    if (loaded.error) return loaded;
    const { task } = loaded.data;

    const now = this.dependencies.now();
    const approved = await this.dependencies.agentTasks.transition(task.id, ["needs_approval"], {
      state: "queued",
      approvedByUserId: input.userId,
      approvedAt: now,
      deadlineAt: deadlineAfterWait(task, now),
      awaitingUserId: null,
      waitingSince: null,
    });
    if (approved.error) return approved;
    if (!approved.data) return err(ALREADY_DEALT_WITH);
    await this.dependencies.auditLogger.log({
      actorId: input.userId,
      action: "agent.task.approved",
      resourceType: "session",
      resourceId: task.sessionId,
      metadata: agentTaskAuditMetadata(task),
    });
    return ok(approved.data);
  }
}

export type DeclineAgentRequestDependencies = PersonAgentTaskDependencies &
  AskPersonDependencies & { auditLogger: IAuditLogger };

// A person decides the request must not go (ADR-071 §6). Nothing is sent, and the
// step's reviewer is asked for the result instead.
export class DeclineAgentRequest {
  constructor(private readonly dependencies: DeclineAgentRequestDependencies) {}

  async execute(input: PersonAgentTaskInput): Promise<Result<AgentTask>> {
    const loaded = await loadTaskForPerson(this.dependencies, input, ["needs_approval"]);
    if (loaded.error) return loaded;
    const { task, session } = loaded.data;

    const declined = await askPerson(this.dependencies, {
      task,
      session,
      need: "result",
      patch: { failureReason: `Sending this to ${task.agentName} was not approved.` },
      actingUserId: input.userId,
    });
    if (declined.error) return declined;
    if (!declined.data) return err(ALREADY_DEALT_WITH);
    await this.dependencies.auditLogger.log({
      actorId: input.userId,
      action: "agent.task.declined",
      resourceType: "session",
      resourceId: task.sessionId,
      metadata: agentTaskAuditMetadata(task),
    });
    return ok(declined.data);
  }
}
