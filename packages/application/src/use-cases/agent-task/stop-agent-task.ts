import { ok, type AgentTask, type IAuditLogger, type Result } from "@wayfinder/domain";
import { loadTaskForPerson, type PersonAgentTaskDependencies, type PersonAgentTaskInput } from "./person-agent-task";

export interface StopAgentTaskDependencies extends PersonAgentTaskDependencies {
  auditLogger: IAuditLogger;
}

// Ends the run rather than supply a result (ADR-071 §6). Cancelling the session is
// all it does: the worker then closes the task and tells the agent.
export class StopAgentTask {
  constructor(private readonly dependencies: StopAgentTaskDependencies) {}

  async execute(input: PersonAgentTaskInput): Promise<Result<AgentTask>> {
    const loaded = await loadTaskForPerson(this.dependencies, input, ["needs_reply", "needs_result"]);
    if (loaded.error) return loaded;
    const { task, session } = loaded.data;
    const cancelled = await this.dependencies.sessions.update(session.id, {
      status: "cancelled",
      expectedVersion: session.version,
    });
    if (cancelled.error) return cancelled;
    await this.dependencies.auditLogger.log({
      actorId: input.userId,
      action: "agent.task.stopped",
      resourceType: "session",
      resourceId: task.sessionId,
      metadata: {
        agentTaskId: task.id,
        nodeId: task.nodeId,
        agentId: task.agentId,
        agentName: task.agentName,
        failureReason: task.failureReason,
      },
    });
    return ok(task);
  }
}
