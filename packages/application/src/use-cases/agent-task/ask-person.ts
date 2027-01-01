import {
  isUnattendedOrigin,
  type AgentTask,
  type AgentTaskNeed,
  type AgentTaskPatch,
  type IAgentTaskRepository,
  type IReportingLineResolver,
  type Result,
  type Session,
} from "@wayfinder/domain";
import type { SessionGraphDependencies } from "../../services/resolve-session-graph";
import type { IUnattendedIncidentNotifier } from "../notifications/notify-unattended-incident";
import { findTaskNode, resolvePersonNeeded } from "./agent-task-context";

export interface AskPersonDependencies {
  agentTasks: Pick<IAgentTaskRepository, "transition">;
  graph: SessionGraphDependencies;
  reportingLines: IReportingLineResolver;
  incidents: IUnattendedIncidentNotifier;
  now: () => Date;
}

export interface AskPersonInput {
  task: AgentTask;
  session: Session;
  need: AgentTaskNeed;
  patch: AgentTaskPatch;
  // Whoever caused this by acting in the chat, and so needs no notice of it.
  actingUserId?: string;
}

// Hands a task to the person it now needs and tells them (ADR-071 §6). Null when
// the task left the state it was read in meanwhile.
export const askPerson = async (
  dependencies: AskPersonDependencies,
  input: AskPersonInput,
): Promise<Result<AgentTask | null>> => {
  const { task, session, need } = input;
  const node = await findTaskNode(dependencies.graph, session, task);
  if (node.error) return node;
  const personId = await resolvePersonNeeded(dependencies.reportingLines, need, task, session, node.data);
  const waiting = await dependencies.agentTasks.transition(task.id, [task.state], {
    ...input.patch,
    state: `needs_${need}`,
    awaitingUserId: personId,
    waitingSince: dependencies.now(),
    claimedAt: null,
  });
  if (waiting.error || !waiting.data) return waiting;

  // In a manual run approval is asked for the moment the person reaches the step.
  const isInTheChat = need === "approval" && !isUnattendedOrigin(session.origin);
  if (isInTheChat || personId === input.actingUserId) return waiting;
  await dependencies.incidents.execute({
    kind: "agent_task_needs_person",
    need,
    session,
    stepName: node.data?.name || "a step",
    agentName: task.agentName,
    recipientUserId: personId,
    // A task can stop for several questions; each one is its own incident.
    incidentId: `${task.id}:${need}:${waiting.data.exchange.length}`,
  });
  return waiting;
};
