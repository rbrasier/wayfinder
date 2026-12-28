import {
  domainError,
  err,
  ok,
  validateAgentFieldValues,
  type AgentFieldValues,
  type AgentTask,
  type IAuditLogger,
  type ILanguageModel,
  type IUnitOfWork,
  type Result,
} from "@wayfinder/domain";
import { coerceGroupItems, extractStructuredFields } from "../document/structured-fields";
import {
  ALREADY_DEALT_WITH,
  loadTaskForPerson,
  type PersonAgentTaskDependencies,
  type PersonAgentTaskInput,
} from "./person-agent-task";
import { recordAgentResult } from "./record-agent-result";

const READ_RESULT_INSTRUCTION =
  "A person is entering the result of a task by hand. Copy what they wrote into the fields, keeping their own words and figures. Never work out, assume or add anything they did not write: leave a field blank when they did not give it.";

export interface DraftAgentResultDependencies extends PersonAgentTaskDependencies {
  languageModel: ILanguageModel;
}

// Reads what a person typed into the step's fields for them to check (ADR-071 §6).
// Nothing here is the result yet: that takes ConfirmAgentResult.
export class DraftAgentResult {
  constructor(private readonly dependencies: DraftAgentResultDependencies) {}

  async execute(
    input: PersonAgentTaskInput & { text: string },
  ): Promise<Result<{ values: AgentFieldValues; problems: string[] }>> {
    if (input.text.trim().length === 0) return err(domainError("VALIDATION_FAILED", "Type the result first."));
    const loaded = await loadTaskForPerson(this.dependencies, input, ["needs_result"]);
    if (loaded.error) return loaded;
    const { task } = loaded.data;
    const fields = task.request.outputFields;

    const read = await extractStructuredFields(this.dependencies.languageModel, {
      fields,
      transcript: input.text,
      contextDocs: [],
      instruction: READ_RESULT_INSTRUCTION,
      purpose: "agentTaskResult",
      userId: input.userId,
      flowId: task.flowId,
      sessionId: task.sessionId,
    });
    if (read.error) return read;

    const values: AgentFieldValues = Object.fromEntries(
      fields.map((field) => {
        const value = read.data[field.key];
        if (field.type === "group") return [field.key, coerceGroupItems(field, value)];
        return [field.key, typeof value === "string" ? value : ""];
      }),
    );
    const drafted = await this.dependencies.agentTasks.transition(task.id, ["needs_result"], { draftResult: values });
    if (drafted.error) return drafted;
    if (!drafted.data) return err(ALREADY_DEALT_WITH);
    return ok({ values, problems: validateAgentFieldValues(fields, values) });
  }
}

export interface ConfirmAgentResultDependencies extends PersonAgentTaskDependencies {
  unitOfWork: IUnitOfWork;
  auditLogger: IAuditLogger;
  now: () => Date;
}

const onlyKnownFields = (task: AgentTask, values: AgentFieldValues): AgentFieldValues =>
  Object.fromEntries(
    task.request.outputFields.map((field) => [field.key, values[field.key] ?? (field.type === "group" ? [] : "")]),
  );

// Stores the fields a person confirmed as the step's result, recorded as theirs.
export class ConfirmAgentResult {
  constructor(private readonly dependencies: ConfirmAgentResultDependencies) {}

  async execute(input: PersonAgentTaskInput & { values: AgentFieldValues }): Promise<Result<AgentTask>> {
    const loaded = await loadTaskForPerson(this.dependencies, input, ["needs_result"]);
    if (loaded.error) return loaded;
    const { task } = loaded.data;
    const values = onlyKnownFields(task, input.values);
    const problems = validateAgentFieldValues(task.request.outputFields, values);
    if (problems.length > 0) return err(domainError("VALIDATION_FAILED", problems.join(" ")));

    const recorded = await recordAgentResult(this.dependencies.unitOfWork, {
      task,
      from: ["needs_result"],
      values,
      suppliedBy: { kind: "person", userId: input.userId },
      message: `The result of this task was entered by hand, because ${task.agentName} could not finish it.`,
      now: this.dependencies.now(),
    });
    if (recorded.error) return recorded;
    await this.dependencies.auditLogger.log({
      actorId: input.userId,
      action: "agent.task.result_entered",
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
