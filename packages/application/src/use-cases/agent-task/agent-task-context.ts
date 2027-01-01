import {
  isUnattendedOrigin,
  ok,
  type AgentTask,
  type AgentTaskNeed,
  type AiTaskNodeConfig,
  type FlowNode,
  type IReportingLineResolver,
  type Result,
  type Session,
} from "@wayfinder/domain";
import { resolveSessionGraph, type SessionGraphDependencies } from "../../services/resolve-session-graph";
import { resolveTaskReviewer } from "../../services/resolve-task-reviewer";

export const isSessionOnTask = (session: Session, task: AgentTask): boolean =>
  session.status === "active" &&
  session.currentNodeId === task.nodeId &&
  session.pendingExecutions[task.correlationId] !== undefined;

export const findTaskNode = async (
  graph: SessionGraphDependencies,
  session: Session,
  task: AgentTask,
): Promise<Result<FlowNode | null>> => {
  const resolved = await resolveSessionGraph(session, graph);
  if (resolved.error) return resolved;
  return ok(resolved.data.nodes.find((node) => node.id === task.nodeId) ?? null);
};

// Who the agent waits for (ADR-071 §6). In a manual run, approval to send and a
// question go to the person the step was started for; everything else goes to the
// step's reviewer.
export const resolvePersonNeeded = async (
  reportingLines: IReportingLineResolver,
  need: AgentTaskNeed,
  task: AgentTask,
  session: Session,
  node: FlowNode | null,
): Promise<string> => {
  if (need !== "result" && !isUnattendedOrigin(session.origin)) return task.actorId ?? session.userId;
  const reviewer = (node?.config as unknown as Partial<AiTaskNodeConfig> | undefined)?.reviewer;
  return reviewer ? resolveTaskReviewer(reportingLines, reviewer, session.userId) : session.userId;
};
