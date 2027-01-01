import {
  domainError,
  err,
  ok,
  type AgentFieldValues,
  type AgentTask,
  type AgentTaskPatch,
  type AgentTaskState,
  type IUnitOfWork,
  type Result,
  type StepOutputSupplier,
} from "@wayfinder/domain";
import { clearPendingExecution } from "../../services/pending-executions";
import { buildStepOutputFields } from "../document/step-output-fields";

// Every output field and nothing else, blank where no value was given.
export const valuesForFields = (task: AgentTask, values: AgentFieldValues): AgentFieldValues =>
  Object.fromEntries(
    task.request.outputFields.map((field) => [field.key, values[field.key] ?? (field.type === "group" ? [] : "")]),
  );

export interface RecordAgentResultInput {
  task: AgentTask;
  // The states the task may still be in; anything else means someone got there first.
  from: readonly AgentTaskState[];
  values: AgentFieldValues;
  suppliedBy: StepOutputSupplier;
  message: string;
  patch?: AgentTaskPatch;
  now: Date;
}

// Stores the result of an agent's step and closes the attempt, all or nothing
// (ADR-071 §8). The message and step output match what Wayfinder's own AI task
// writes, but with no confidence: nothing scored it.
export const recordAgentResult = (unitOfWork: IUnitOfWork, input: RecordAgentResultInput): Promise<Result<void>> =>
  unitOfWork.withTransaction(async (repositories) => {
    const { task, now, suppliedBy } = input;
    const closed = await repositories.agentTasks.transition(task.id, input.from, {
      ...input.patch,
      state: "succeeded",
      finishedAt: now,
      claimedAt: null,
      awaitingUserId: null,
      waitingSince: null,
      draftResult: null,
      failureReason: null,
    });
    if (closed.error) return closed;
    if (!closed.data) return err(domainError("CONFLICT", "This task has already been dealt with."));

    const fields = buildStepOutputFields(task.request.outputFields, input.values).map((field) => ({
      ...field,
      suppliedBy,
    }));
    const agentName = suppliedBy.kind === "agent" ? { suppliedByAgent: suppliedBy.agentName } : {};
    const message = await repositories.sessionMessages.create({
      sessionId: task.sessionId,
      role: "assistant",
      content: input.message,
      stepNodeId: task.nodeId,
      confidence: null,
      aiPayload: {
        response: input.message,
        rationale: "",
        stepCompleteConfidence: null,
        contextGathered: fields
          .filter((field) => field.type !== "group")
          .map((field) => ({ key: field.label, value: field.value, ...agentName })),
      },
    });
    if (message.error) return message;

    const recorded = await repositories.sessionStepOutputs.create({
      sessionId: task.sessionId,
      flowId: task.flowId,
      nodeId: task.nodeId,
      messageId: message.data.id,
      fields,
    });
    if (recorded.error) return recorded;

    const cleared = await clearPendingExecution(repositories.sessions, task.sessionId, task.correlationId);
    return cleared.error ? cleared : ok(undefined);
  });
