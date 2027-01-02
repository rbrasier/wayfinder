import {
  allowsNoAgentResult,
  domainError,
  err,
  ok,
  type AgentTask,
  type AiTaskNodeConfig,
  type IAuditLogger,
  type IUnitOfWork,
  type Result,
} from "@wayfinder/domain";
import type { SessionGraphDependencies } from "../../services/resolve-session-graph";
import { findTaskNode } from "./agent-task-context";
import {
  agentTaskAuditMetadata,
  loadTaskForPerson,
  type PersonAgentTaskDependencies,
  type PersonAgentTaskInput,
} from "./person-agent-task";
import { recordAgentResult, valuesForFields } from "./record-agent-result";

export const MAX_NO_RESULT_REASON_CHARS = 2_000;

export interface ContinueWithoutResultDependencies extends PersonAgentTaskDependencies {
  unitOfWork: IUnitOfWork;
  graph: SessionGraphDependencies;
  auditLogger: IAuditLogger;
  now: () => Date;
}

// Carries the run on with the step's fields left blank, where its author allowed
// that (ADR-071 §6). Required fields are not checked: saying there is no result is
// the point, and the reason stands in their place.
export class ContinueWithoutResult {
  constructor(private readonly dependencies: ContinueWithoutResultDependencies) {}

  async execute(input: PersonAgentTaskInput & { reason: string }): Promise<Result<AgentTask>> {
    const reason = input.reason.trim();
    if (!reason) return err(domainError("VALIDATION_FAILED", "Say why there is no result."));
    if (reason.length > MAX_NO_RESULT_REASON_CHARS) {
      return err(domainError("VALIDATION_FAILED", `Keep the reason under ${MAX_NO_RESULT_REASON_CHARS} characters.`));
    }
    const loaded = await loadTaskForPerson(this.dependencies, input, ["needs_result"]);
    if (loaded.error) return loaded;
    const { task, session } = loaded.data;

    const node = await findTaskNode(this.dependencies.graph, session, task);
    if (node.error) return node;
    if (!node.data || !allowsNoAgentResult(node.data.config as unknown as AiTaskNodeConfig)) {
      return err(domainError("VALIDATION_FAILED", "This step cannot continue without a result."));
    }

    const recorded = await recordAgentResult(this.dependencies.unitOfWork, {
      task,
      from: ["needs_result"],
      values: valuesForFields(task, {}),
      suppliedBy: { kind: "person", userId: input.userId, noResultReason: reason },
      message: `The flow carried on without a result for this task. Reason given: ${reason}`,
      now: this.dependencies.now(),
    });
    if (recorded.error) return recorded;
    await this.dependencies.auditLogger.log({
      actorId: input.userId,
      action: "agent.task.continued_without_result",
      resourceType: "session",
      resourceId: task.sessionId,
      metadata: { ...agentTaskAuditMetadata(task), failureReason: task.failureReason, reason },
    });
    return ok(task);
  }
}
