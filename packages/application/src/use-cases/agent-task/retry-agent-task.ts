import {
  aiTaskPerformerOf,
  DEFAULT_AGENT_TIME_LIMIT_MINUTES,
  domainError,
  err,
  type AgentTask,
  type AiTaskNodeConfig,
  type IAuditLogger,
  type IRemoteAgentClient,
  type IUnitOfWork,
  type Result,
  type Session,
} from "@wayfinder/domain";
import { findCallableAgent, type AgentLookup } from "../../services/find-callable-agent";
import type { SessionGraphDependencies } from "../../services/resolve-session-graph";
import { findTaskNode } from "./agent-task-context";
import { createAgentTask } from "./create-agent-task";
import {
  agentTaskAuditMetadata,
  ALREADY_DEALT_WITH,
  loadTaskForPerson,
  type PersonAgentTaskDependencies,
  type PersonAgentTaskInput,
} from "./person-agent-task";

export interface RetryAgentTaskDependencies extends PersonAgentTaskDependencies {
  agentLookup: AgentLookup;
  client: Pick<IRemoteAgentClient, "cancelTask">;
  graph: SessionGraphDependencies;
  unitOfWork: IUnitOfWork;
  auditLogger: IAuditLogger;
  newId: () => string;
  now: () => Date;
}

// Sends the same request to the agent again as a new attempt (ADR-071 §6). Always a
// person's choice, because the agent may act on both.
export class RetryAgentTask {
  constructor(private readonly dependencies: RetryAgentTaskDependencies) {}

  async execute(input: PersonAgentTaskInput): Promise<Result<AgentTask>> {
    const loaded = await loadTaskForPerson(this.dependencies, input, ["needs_reply", "needs_result"]);
    if (loaded.error) return loaded;
    const { task, session } = loaded.data;

    const found = await findCallableAgent(this.dependencies.agentLookup, task.agentId);
    if (found.error) return found;
    const { agent, unavailable } = found.data;
    if (!agent) return err(domainError("VALIDATION_FAILED", unavailable));

    const timeLimitMinutes = await this.timeLimitMinutes(session, task);
    const now = this.dependencies.now();
    const created = await createAgentTask(
      this.dependencies.unitOfWork,
      now,
      {
        sessionId: task.sessionId,
        flowId: task.flowId,
        nodeId: task.nodeId,
        agentId: agent.id,
        agentName: agent.label,
        agentClassification: agent.classification,
        attempt: task.attempt + 1,
        correlationId: this.dependencies.newId(),
        request: task.request,
        actorId: task.actorId,
        // The same request to the same agent, so an approval given for it still holds.
        approvedByUserId: task.approvedByUserId,
        approvedAt: task.approvedAt,
        deadlineAt: new Date(now.getTime() + timeLimitMinutes * 60_000),
      },
      {
        correlationId: task.correlationId,
        close: async (repositories) => {
          const closed = await repositories.agentTasks.transition(task.id, ["needs_reply", "needs_result"], {
            state: "retried",
            finishedAt: now,
            awaitingUserId: null,
            waitingSince: null,
            draftResult: null,
          });
          return closed.error || closed.data ? closed : err(ALREADY_DEALT_WITH);
        },
      },
    );
    if (created.error) return created;

    // The first attempt may still be open at the agent, waiting for an answer.
    if (task.remoteTaskId) await this.dependencies.client.cancelTask(agent, task.remoteTaskId);
    await this.dependencies.auditLogger.log({
      actorId: input.userId,
      action: "agent.task.retried",
      resourceType: "session",
      resourceId: task.sessionId,
      metadata: {
        ...agentTaskAuditMetadata(created.data),
        previousAgentTaskId: task.id,
        failureReason: task.failureReason,
      },
    });
    return created;
  }

  private async timeLimitMinutes(session: Session, task: AgentTask): Promise<number> {
    const node = await findTaskNode(this.dependencies.graph, session, task);
    if (node.error || !node.data) return DEFAULT_AGENT_TIME_LIMIT_MINUTES;
    const performer = aiTaskPerformerOf(node.data.config as unknown as AiTaskNodeConfig);
    return performer.kind === "agent" ? performer.timeLimitMinutes : DEFAULT_AGENT_TIME_LIMIT_MINUTES;
  }
}
