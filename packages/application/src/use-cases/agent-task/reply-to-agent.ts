import {
  deadlineAfterWait,
  domainError,
  err,
  ok,
  type AgentTask,
  type IAuditLogger,
  type Result,
} from "@wayfinder/domain";
import {
  ALREADY_DEALT_WITH,
  loadTaskForPerson,
  type PersonAgentTaskDependencies,
  type PersonAgentTaskInput,
} from "./person-agent-task";

export const MAX_AGENT_REPLY_CHARS = 20_000;

export interface ReplyToAgentDependencies extends PersonAgentTaskDependencies {
  auditLogger: IAuditLogger;
  now: () => Date;
}

// Answers an agent's question with a person's exact words (ADR-071 §6). Queues the
// reply; the scheduler tick sends it, so it is sent at most once like any message.
export class ReplyToAgent {
  constructor(private readonly dependencies: ReplyToAgentDependencies) {}

  async execute(input: PersonAgentTaskInput & { text: string }): Promise<Result<AgentTask>> {
    if (input.text.trim().length === 0) return err(domainError("VALIDATION_FAILED", "Type a reply for the agent."));
    if (input.text.length > MAX_AGENT_REPLY_CHARS) {
      return err(domainError("VALIDATION_FAILED", `Keep the reply under ${MAX_AGENT_REPLY_CHARS} characters.`));
    }
    const loaded = await loadTaskForPerson(this.dependencies, input, ["needs_reply"]);
    if (loaded.error) return loaded;
    const { task } = loaded.data;

    const now = this.dependencies.now();
    const queued = await this.dependencies.agentTasks.transition(task.id, ["needs_reply"], {
      state: "queued",
      exchange: [...task.exchange, { at: now.toISOString(), from: "person", userId: input.userId, text: input.text }],
      deadlineAt: deadlineAfterWait(task, now),
      awaitingUserId: null,
      waitingSince: null,
    });
    if (queued.error) return queued;
    if (!queued.data) return err(ALREADY_DEALT_WITH);
    await this.dependencies.auditLogger.log({
      actorId: input.userId,
      action: "agent.task.replied",
      resourceType: "session",
      resourceId: task.sessionId,
      metadata: { agentTaskId: task.id, nodeId: task.nodeId, agentId: task.agentId, agentName: task.agentName },
    });
    return ok(queued.data);
  }
}
