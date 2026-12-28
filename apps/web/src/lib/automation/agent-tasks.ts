import type { AdvanceAgentTasks } from "@wayfinder/application";
import type { getContainer } from "@/lib/container";
import { buildAdvanceUnattendedRun } from "./unattended-runs";

type Container = ReturnType<typeof getContainer>;

// The worker for tasks handed to registered agents (ADR-071 §3), joined to the run
// driver that carries on from a finished step.
export const buildAdvanceAgentTasks = (container: Container): AdvanceAgentTasks =>
  container.services.buildAdvanceAgentTasks({
    continueRun: (sessionId) => buildAdvanceUnattendedRun(container).execute({ sessionId }),
    onChanged: (sessionId) => void container.services.sessionEvents.publish(sessionId, { type: "session.updated" }),
  });

// Fire-and-forget, so a person does not wait a scheduler tick to see their action
// take effect. Nothing depends on it: the tick picks up whatever it leaves.
export const kickAgentTask = (container: Container, agentTaskId: string): void => {
  const logFailure = (message: string, stack: string | null) =>
    container.services.errorLogger.log({
      level: "error",
      message: `Agent task could not be worked: ${message}`,
      stack,
      page: "automation/agent-tasks",
      metadata: { agentTaskId },
    });
  void buildAdvanceAgentTasks(container)
    .executeOne(agentTaskId)
    .then((result) => (result.error ? logFailure(result.error.message, null) : undefined))
    .catch((cause: unknown) =>
      logFailure(cause instanceof Error ? cause.message : String(cause), cause instanceof Error ? (cause.stack ?? null) : null),
    );
};
