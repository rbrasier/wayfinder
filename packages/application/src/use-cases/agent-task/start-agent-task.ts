import {
  isAgentTaskOpen,
  ok,
  type AgentTask,
  type AgentTaskRequest,
  type AiTaskNodeConfig,
  type AiTaskPerformer,
  type Flow,
  type FlowNode,
  type IAgentTaskRepository,
  type ILanguageModel,
  type ISessionStepOutputRepository,
  type IUnitOfWork,
  type Result,
  type Session,
  type SessionMessage,
} from "@wayfinder/domain";
import { accumulateInsights } from "../../services/accumulate-insights";
import { findCallableAgent, type AgentLookup } from "../../services/find-callable-agent";
import { resolveFieldValues } from "../../services/resolve-field-values";
import { createAgentTask } from "./create-agent-task";

export interface StartAgentTaskInput {
  session: Session;
  flow: Flow;
  node: FlowNode;
  messages: SessionMessage[];
  config: AiTaskNodeConfig;
  performer: Extract<AiTaskPerformer, { kind: "agent" }>;
}

export type StartAgentTaskOutput = { outcome: "waiting_on_agent" | "agent_finished"; agentTaskId: string };

export interface StartAgentTaskDependencies {
  unitOfWork: IUnitOfWork;
  agentLookup: AgentLookup;
  agentTasks: Pick<IAgentTaskRepository, "findLatest">;
  sessionStepOutputs: Pick<ISessionStepOutputRepository, "listBySession">;
  languageModel: ILanguageModel;
  newId: () => string;
  now: () => Date;
}

const UNREGISTERED_NAME = "Unregistered agent";

const transcriptOf = (messages: SessionMessage[]): string =>
  messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`)
    .join("\n\n");

// Hands an AI task to its registered agent (ADR-071 §3). Only stores the task; the
// scheduler tick sends it, so the turn that reached the step never waits on the
// agent. Safe to call again: an attempt under way is left alone, and one that has
// finished is reported so the run can move on.
export class StartAgentTask {
  constructor(private readonly dependencies: StartAgentTaskDependencies) {}

  async execute(input: StartAgentTaskInput): Promise<Result<StartAgentTaskOutput>> {
    const latest = await this.dependencies.agentTasks.findLatest(input.session.id, input.node.id);
    if (latest.error) return latest;
    const resumed = this.resumeFrom(latest.data, input.session);
    if (resumed) return ok(resumed);

    const found = await findCallableAgent(this.dependencies.agentLookup, input.performer.agentId);
    if (found.error) return found;
    // One that may not be called still gets its task: the worker finds the same and
    // asks the reviewer, where refusing here would fail the run.
    const agent = found.data.agent ?? found.data.registered;
    const request = await this.buildRequest(input);
    if (request.error) return request;

    const { newId, now } = this.dependencies;
    const created = await createAgentTask(this.dependencies.unitOfWork, now(), {
      sessionId: input.session.id,
      flowId: input.flow.id,
      nodeId: input.node.id,
      agentId: agent?.id ?? null,
      agentName: agent?.label ?? UNREGISTERED_NAME,
      // Unknown, so marked as the riskier kind, as an unlabelled agent is.
      agentClassification: agent?.classification ?? "external",
      attempt: (latest.data?.attempt ?? 0) + 1,
      correlationId: newId(),
      request: request.data,
      actorId: input.session.userId,
      deadlineAt: new Date(now().getTime() + input.performer.timeLimitMinutes * 60_000),
    });
    if (created.error) return created;
    return ok({ outcome: "waiting_on_agent", agentTaskId: created.data.id });
  }

  // An open attempt whose pending entry is gone belongs to an earlier visit to the
  // step; the tick closes it, and this visit gets its own.
  private resumeFrom(latest: AgentTask | null, session: Session): StartAgentTaskOutput | null {
    if (!latest) return null;
    if (isAgentTaskOpen(latest.state) && session.pendingExecutions[latest.correlationId]) {
      return { outcome: "waiting_on_agent", agentTaskId: latest.id };
    }
    if (latest.state === "succeeded" && !latest.consumedAt) {
      return { outcome: "agent_finished", agentTaskId: latest.id };
    }
    return null;
  }

  private async buildRequest(input: StartAgentTaskInput): Promise<Result<AgentTaskRequest>> {
    const { session, flow, messages, config } = input;
    const outputs = await this.dependencies.sessionStepOutputs.listBySession(session.id);
    if (outputs.error) return outputs;
    const fields = config.inputFields ?? [];
    const values = await resolveFieldValues(this.dependencies.languageModel, {
      fields,
      valueSources: config.inputFieldValues ?? {},
      priorStepOutputs: outputs.data,
      insights: accumulateInsights(messages),
      transcript: transcriptOf(messages),
      contextDocs: flow.contextDocs,
      instruction: config.instruction,
      purpose: "aiTask",
      userId: session.userId,
      flowId: flow.id,
      sessionId: session.id,
      triggerInputs: session.triggerPayload?.inputs,
    });
    if (values.error) return values;
    return ok({
      instruction: config.instruction,
      inputs: fields.map((field) => ({ key: field.key, label: field.label, value: values.data[field.key] ?? "" })),
      outputFields: config.structuredFields,
    });
  }
}
