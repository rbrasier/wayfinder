import { isUnattendedOrigin, type FlowNodeType } from "@wayfinder/domain";
import type { getContainer } from "@/lib/container";
import { kickUnattendedRun, prepareConversationalStep } from "./unattended-runs";

type Container = ReturnType<typeof getContainer>;

// Steps the run driver can take without a person (ADR-065 §2).
const DRIVER_STEPS: readonly FlowNodeType[] = ["ai_task", "email", "auto", "mcp"];

export interface AgentStepResult {
  sessionId: string;
  correlationId?: string;
  nodeId: string;
  status: "completed" | "failed";
  data: Record<string, unknown>;
  message?: string;
}

// An A2A agent step's result (its task, polled to the end): apply it as any auto
// result is applied (which also records it in the chat), then hand the session
// to whatever comes next. A stale or repeated result is ignored.
export const applyAgentStepResult = async (
  container: Container,
  result: AgentStepResult,
): Promise<{ applied: boolean; advanced: boolean } | { error: string }> => {
  const applied = await container.useCases.applyAutoNodeResult.execute(result);
  if (applied.error) return { error: applied.error.message };
  if (applied.data.advanced) await continueSession(container, result.sessionId);
  return applied.data;
};

const continueSession = async (container: Container, sessionId: string) => {
  const session = await container.repos.sessions.findById(sessionId);
  if (session.error || !session.data?.currentNodeId) return;
  const node = await container.repos.flowNodes.findById(session.data.currentNodeId);
  if (node.error || !node.data) return;

  if (isUnattendedOrigin(session.data.origin) || DRIVER_STEPS.includes(node.data.type)) {
    kickUnattendedRun(container, { sessionId });
    return;
  }
  if (node.data.type === "conversational") await prepareConversationalStep(container, session.data, node.data);
};
