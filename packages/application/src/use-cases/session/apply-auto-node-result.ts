import {
  citationsForValue,
  ok,
  type AutoNodeConfig,
  type FlowNode,
  type IFlowEdgeRepository,
  type IFlowNodeRepository,
  type ISessionRepository,
  type ISessionStepOutputRepository,
  type NodeExecutionOutput,
  type PendingExecutions,
  type Result,
  type Session,
  type StepOutputField,
  type ToolRecordCitation,
} from "@wayfinder/domain";
import { recordAutoStepOutcome, type AutoStepOutcomeMessages } from "./auto-step-outcome";
import { updatePendingExecutions, withoutEntry, type SessionExtras } from "./pending-executions";
import { coerceStructuredFields, coerceVerbatimFields } from "../document/structured-fields";
import type { ISessionCompleteNotifier } from "../notifications/notify-on-session-complete";
import type { ISessionStepCompleteNotifier } from "../notifications/notify-on-step-complete";

export interface ApplyAutoNodeResultInput {
  sessionId: string;
  correlationId?: string;
  nodeId: string;
  status: NodeExecutionOutput["status"];
  data: Record<string, unknown>;
  message?: string;
  // Set by the MCP dispatch when the step ran a verbatim-only connection
  // (ADR-053 §5). The ordinary coercion trims, which is itself a
  // transformation, so the guarantee has to reach as far as the write.
  verbatim?: boolean;
  // The source records an MCP result pointed at (ADR-062 §6). Each captured
  // field carries only the records its own value draws on, so a document built
  // from the step can be traced back without a field claiming a source it never
  // used.
  citations?: ToolRecordCitation[];
}

const withCitations = (
  fields: StepOutputField[],
  citations: ToolRecordCitation[] | undefined,
): StepOutputField[] => {
  if (!citations || citations.length === 0) return fields;
  return fields.map((field) => {
    const relevant = citationsForValue(field.value, citations);
    return relevant.length > 0 ? { ...field, citations: relevant } : field;
  });
};

export interface ApplyAutoNodeResultOutput {
  applied: boolean;
  advanced: boolean;
}

const ignored: Result<ApplyAutoNodeResultOutput> = ok({ applied: false, advanced: false });

export class ApplyAutoNodeResult {
  constructor(
    private readonly sessions: ISessionRepository,
    private readonly flowNodes: IFlowNodeRepository,
    private readonly flowEdges: IFlowEdgeRepository,
    private readonly sessionStepOutputs: ISessionStepOutputRepository,
    private readonly sessionCompleteNotifier?: ISessionCompleteNotifier,
    private readonly sessionStepCompleteNotifier?: ISessionStepCompleteNotifier,
    private readonly outcomeMessages?: AutoStepOutcomeMessages,
  ) {}

  async execute(input: ApplyAutoNodeResultInput): Promise<Result<ApplyAutoNodeResultOutput>> {
    const sessionResult = await this.sessions.findById(input.sessionId);
    if (sessionResult.error) return sessionResult;
    if (!sessionResult.data) return ignored;
    const session = sessionResult.data;

    const correlationId = this.resolveCorrelationId(session.pendingExecutions, input);
    if (!correlationId) return ignored;
    const request = session.pendingExecutions[correlationId]?.request;
    const nodeResult = await this.flowNodes.findById(input.nodeId);
    const node = nodeResult.error ? null : nodeResult.data;

    const applied = await this.applyResult(session, correlationId, input, node);
    if (applied.error || !node || node.type !== "auto" || !this.outcomeMessages) return applied;
    await recordAutoStepOutcome(this.outcomeMessages, {
      sessionId: session.id,
      node,
      status: input.status === "completed" ? "completed" : "failed",
      data: input.data,
      message: input.message,
      request,
    });
    return applied;
  }

  private async applyResult(
    session: Session,
    correlationId: string,
    input: ApplyAutoNodeResultInput,
    node: FlowNode | null,
  ): Promise<Result<ApplyAutoNodeResultOutput>> {
    if (input.status !== "completed") {
      const cleared = await this.commit(session.id, correlationId);
      if (cleared.error) return cleared;
      return ok({ applied: true, advanced: false });
    }

    if (node) await this.persistStepOutput(session.flowId, input, node);

    // The auto node's execution has succeeded, so the step is complete here
    // regardless of whether the session then advances or parks at a fork.
    void this.sessionStepCompleteNotifier
      ?.execute({ session, completedNodeId: input.nodeId })
      .catch(() => undefined);

    return this.advance(session.id, session.flowId, session.currentNodeId, input.nodeId, correlationId);
  }

  private commit(sessionId: string, correlationId: string, extras: SessionExtras = {}): Promise<Result<Session>> {
    return updatePendingExecutions(this.sessions, sessionId, withoutEntry(correlationId), extras);
  }

  private resolveCorrelationId(
    pending: PendingExecutions,
    input: ApplyAutoNodeResultInput,
  ): string | null {
    if (input.correlationId) {
      const entry = pending[input.correlationId];
      return entry && entry.nodeId === input.nodeId ? input.correlationId : null;
    }
    const match = Object.entries(pending).find(([, entry]) => entry.nodeId === input.nodeId);
    return match ? match[0] : null;
  }

  // Best-effort: a persist failure must not block the session from advancing,
  // mirroring the existing best-effort step-output capture in GenerateDocument.
  private async persistStepOutput(flowId: string, input: ApplyAutoNodeResultInput, node: FlowNode): Promise<void> {
    const config = node.config as unknown as AutoNodeConfig;
    const responseFields = config.responseFields ?? [];
    const fields = input.verbatim
      ? coerceVerbatimFields(responseFields, input.data)
      : coerceStructuredFields(responseFields, input.data);

    await this.sessionStepOutputs.create({
      sessionId: input.sessionId,
      flowId,
      nodeId: input.nodeId,
      messageId: null,
      fields: withCitations(fields, input.citations),
    });
  }

  private async advance(
    sessionId: string,
    flowId: string,
    currentNodeId: string | null,
    nodeId: string,
    correlationId: string,
  ): Promise<Result<ApplyAutoNodeResultOutput>> {
    const edgesResult = await this.flowEdges.listByFlow(flowId);
    if (edgesResult.error) return edgesResult;

    const outgoing = edgesResult.data.filter((edge) => edge.fromNodeId === nodeId);

    if (outgoing.length === 0) {
      const completed = await this.commit(sessionId, correlationId, { status: "complete" });
      if (completed.error) return completed;
      // Fire-and-forget so a slow SMTP server can never stall the callback;
      // the notifier records its own outcome in the outbox and never throws.
      void this.sessionCompleteNotifier?.execute({ session: completed.data }).catch(() => undefined);
      return ok({ applied: true, advanced: true });
    }

    // An auto callback cannot make an AI branch choice, so a fork is left at the
    // current node (observable via the cleared pending map) rather than guessed.
    if (outgoing.length > 1) {
      const cleared = await this.commit(sessionId, correlationId);
      if (cleared.error) return cleared;
      return ok({ applied: true, advanced: false });
    }

    const newNodeId = outgoing[0]!.toNodeId;
    const updated = await this.commit(sessionId, correlationId, {
      currentNodeId: newNodeId,
      graphCheckpoint: { currentNodeId: newNodeId, advancedFrom: currentNodeId },
    });
    if (updated.error) return updated;
    return ok({ applied: true, advanced: true });
  }
}
