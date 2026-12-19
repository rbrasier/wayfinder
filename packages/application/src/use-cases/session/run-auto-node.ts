import {
  domainError,
  err,
  ok,
  type AutoNodeConfig,
  type Flow,
  type FlowNode,
  type ILanguageModel,
  type ISessionRepository,
  type ISessionStepOutputRepository,
  type NodeExecutionOutput,
  type Result,
  type Session,
  type SessionMessage,
} from "@wayfinder/domain";
import { accumulateInsights } from "../../services/accumulate-insights";
import { resolveFieldValues } from "../../services/resolve-field-values";
import { blankRequiredInputs } from "./required-inputs";
import { updatePendingExecutions, withoutEntry } from "./pending-executions";
import { autoNodeConfigProblem, autoNodeExecutorFor, type NodeExecutors } from "./auto-node-executor";

export interface RunAutoNodeInput {
  session: Session;
  flow: Flow;
  node: FlowNode;
  messages: SessionMessage[];
  userId: string;
  userRole: "admin" | "user";
}

export interface RunAutoNodeOutput {
  correlationId: string;
  status: NodeExecutionOutput["status"];
  message?: string;
  // The executor's synchronous result data. Only populated when an executor
  // (e.g. the mock) completes inline; n8n returns `pending` with empty data and
  // delivers the real result via the inbound callback.
  data: Record<string, unknown>;
}

export interface RunAutoNodeClock {
  generateCorrelationId: () => string;
  now: () => Date;
}

export type { NodeExecutors } from "./auto-node-executor";

const defaultClock: RunAutoNodeClock = {
  generateCorrelationId: () => globalThis.crypto.randomUUID(),
  now: () => new Date(),
};

const slugify = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const buildTranscript = (messages: SessionMessage[]): string =>
  messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`)
    .join("\n\n")
    .slice(0, 8000);

export class RunAutoNode {
  constructor(
    private readonly sessions: ISessionRepository,
    private readonly languageModel: ILanguageModel,
    private readonly executors: NodeExecutors,
    private readonly sessionStepOutputs: ISessionStepOutputRepository,
    private readonly clock: RunAutoNodeClock = defaultClock,
  ) {}

  async execute(input: RunAutoNodeInput): Promise<Result<RunAutoNodeOutput>> {
    const config = input.node.config as unknown as AutoNodeConfig;

    const configProblem = autoNodeConfigProblem(config, this.executors);
    if (configProblem) return err(domainError("VALIDATION_FAILED", configProblem));

    const requestFields = config.requestFields ?? [];
    const priorOutputs = await this.sessionStepOutputs.listBySession(input.session.id);
    const fieldsResult = await resolveFieldValues(this.languageModel, {
      fields: requestFields,
      valueSources: config.requestFieldValues ?? {},
      priorStepOutputs: priorOutputs.error ? [] : priorOutputs.data,
      insights: accumulateInsights(input.messages),
      transcript: buildTranscript(input.messages),
      contextDocs: input.flow.contextDocs,
      instruction: config.instruction,
      purpose: "autoNodeFields",
      userId: input.userId,
      flowId: input.flow.id,
      sessionId: input.session.id,
    });
    if (fieldsResult.error) return fieldsResult;

    const missingFields = blankRequiredInputs(config, fieldsResult.data);
    if (missingFields.length > 0) {
      return err(domainError("VALIDATION_FAILED", `Required inputs are blank: ${missingFields.join(", ")}.`));
    }

    const correlationId = this.clock.generateCorrelationId();
    const sentAt = this.clock.now().toISOString();

    const recorded = await updatePendingExecutions(this.sessions, input.session.id, (pending) => ({
      ...pending,
      [correlationId]: { nodeId: input.node.id, status: "pending", sentAt, request: fieldsResult.data },
    }));
    if (recorded.error) return recorded;

    const executor = autoNodeExecutorFor(config, this.executors);
    const executed = await executor.execute({
      nodeId: input.node.id,
      sessionId: input.session.id,
      userId: input.userId,
      userRole: input.userRole,
      flowId: input.flow.id,
      flowSlug: slugify(input.flow.name),
      sessionTitle: input.session.title ?? "",
      instruction: config.instruction,
      correlationId,
      webhookUrl: config.webhookUrl,
      fields: fieldsResult.data,
      responseFields: config.responseFields ?? [],
      agentId: config.agentId ?? undefined,
      deadlineSeconds: config.deadlineSeconds,
    });
    if (executed.error) {
      // A refused dispatch will never be called back: leave no pending entry behind.
      await updatePendingExecutions(this.sessions, input.session.id, withoutEntry(correlationId));
      return executed;
    }

    // An A2A agent answered with a task: keep it on the pending entry so the
    // poll can ask after it. An entry the poll cannot see would wait forever, so
    // if the task cannot be stored the step fails now instead.
    const a2aTask = executed.data.a2aTask;
    if (a2aTask) {
      const stored = await updatePendingExecutions(this.sessions, input.session.id, (pending) => {
        const entry = pending[correlationId];
        return entry ? { ...pending, [correlationId]: { ...entry, a2aTask } } : pending;
      });
      if (stored.error) {
        await updatePendingExecutions(this.sessions, input.session.id, withoutEntry(correlationId));
        return stored;
      }
    }

    return ok({
      correlationId,
      status: executed.data.status,
      message: executed.data.message,
      data: executed.data.data,
    });
  }
}
