import {
  domainError,
  err,
  ok,
  type AgentTask,
  type AgentTaskState,
  type IAgentTaskRepository,
  type ISessionRepository,
  type Result,
  type Session,
} from "@wayfinder/domain";
import { isSessionOnTask } from "./agent-task-context";

export interface PersonAgentTaskInput {
  taskId: string;
  userId: string;
}

export interface PersonAgentTaskDependencies {
  agentTasks: IAgentTaskRepository;
  sessions: Pick<ISessionRepository, "findById" | "update">;
}

export const ALREADY_DEALT_WITH = domainError("CONFLICT", "This task has already been dealt with.");

// The one check behind everything a person does on an agent's task (ADR-071 §6):
// the task is waiting, the run is still on it, and this is the person it waits
// for. If that person's account has gone, the run owner stands in.
export const loadTaskForPerson = async (
  dependencies: PersonAgentTaskDependencies,
  input: PersonAgentTaskInput,
  states: readonly AgentTaskState[],
): Promise<Result<{ task: AgentTask; session: Session }>> => {
  const task = await dependencies.agentTasks.findById(input.taskId);
  if (task.error) return task;
  if (!task.data) return err(domainError("NOT_FOUND", "Agent task not found."));
  const session = await dependencies.sessions.findById(task.data.sessionId);
  if (session.error) return session;
  if (!session.data) return err(domainError("NOT_FOUND", "Agent task not found."));

  if ((task.data.awaitingUserId ?? session.data.userId) !== input.userId) {
    return err(domainError("FORBIDDEN", "This task is waiting for someone else."));
  }
  if (!states.includes(task.data.state) || !isSessionOnTask(session.data, task.data)) return err(ALREADY_DEALT_WITH);
  return ok({ task: task.data, session: session.data });
};

// What every audit entry about a task carries, the agent's class included, so an
// auditor can tell internal from external without looking the agent up.
export const agentTaskAuditMetadata = (task: AgentTask): Record<string, unknown> => ({
  agentTaskId: task.id,
  nodeId: task.nodeId,
  agentId: task.agentId,
  agentName: task.agentName,
  agentClassification: task.agentClassification,
});
