import {
  citationsForValue,
  domainError,
  err,
  isUnattendedOrigin,
  ok,
  type AutoNodeConfig,
  type IFlowEdgeRepository,
  type IFlowNodeRepository,
  type ISessionRepository,
  type ISessionStepOutputRepository,
  type NodeExecutionOutput,
  type PendingExecutions,
  type Result,
  type Session,
  type SessionUpdate,
  type StepOutputField,
  type ToolRecordCitation,
} from "@wayfinder/domain";
import { coerceStructuredFields, coerceVerbatimFields } from "../document/structured-fields";
import type { ISessionCompleteNotifier } from "../notifications/notify-on-session-complete";
import type { ISessionStepCompleteNotifier } from "../notifications/notify-on-step-complete";
import type { IUnattendedIncidentNotifier, UnattendedIncident } from "../notifications/notify-unattended-incident";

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
    private readonly incidents?: IUnattendedIncidentNotifier,
  ) {}

  async execute(input: ApplyAutoNodeResultInput): Promise<Result<ApplyAutoNodeResultOutput>> {
    const sessionResult = await this.sessions.findById(input.sessionId);
    if (sessionResult.error) return sessionResult;
    if (!sessionResult.data) return ignored;
    const session = sessionResult.data;

    const correlationId = this.resolveCorrelationId(session.pendingExecutions, input);
    if (!correlationId) return ignored;

    if (input.status !== "completed") return this.recordFailure(session, correlationId, input);

    await this.persistStepOutput(session.flowId, input);

    // The auto node's execution has succeeded, so the step is complete here
    // regardless of whether the session then advances or parks at a fork.
    void this.sessionStepCompleteNotifier
      ?.execute({ session, completedNodeId: input.nodeId })
      .catch(() => undefined);

    return this.advance(session, input.nodeId, correlationId);
  }

  // With its pending entry cleared, a failed step looks to the stalled-run sweep
  // exactly like one that never ran, so it would be run again (ADR-065 §2). The
  // failure on the run stops that until someone retries it. In a chat the person
  // there sees the failure and decides, so nothing is recorded.
  private async recordFailure(
    session: Session,
    correlationId: string,
    input: ApplyAutoNodeResultInput,
  ): Promise<Result<ApplyAutoNodeResultOutput>> {
    const failsRun = isUnattendedOrigin(session.origin) && session.currentNodeId === input.nodeId;
    const incidentId = globalThis.crypto.randomUUID();
    const message = input.message ?? "The step reported a failure.";
    const cleared = await this.commit(
      session.id,
      correlationId,
      failsRun
        ? { runError: { incidentId, nodeId: input.nodeId, code: "step_failed", message, at: new Date().toISOString() } }
        : {},
    );
    if (cleared.error) return cleared;
    if (failsRun) {
      const stepName = await this.stepName(input.nodeId);
      this.alert({ kind: "run_failed", session: cleared.data, stepName, reason: message, incidentId });
    }
    return ok({ applied: true, advanced: false });
  }

  private async stepName(nodeId: string): Promise<string> {
    const node = await this.flowNodes.findById(nodeId);
    return (!node.error && node.data?.name) || "a step";
  }

  // Fire-and-forget, for the same reason as the completion notifiers.
  private alert(incident: UnattendedIncident): void {
    void this.incidents?.execute(incident).catch(() => undefined);
  }

  // The pending-executions blob is read-modify-written by concurrent auto/MCP
  // callbacks, so this write is optimistically versioned and reloads once on a
  // lost race (scaling wall #3). Each attempt re-reads the session, so `remaining`
  // is recomputed from the latest blob rather than a stale snapshot.
  private async commit(
    sessionId: string,
    correlationId: string,
    extra: Pick<
      SessionUpdate,
      "status" | "currentNodeId" | "graphCheckpoint" | "awaitingConfirmationNodeId" | "runError"
    >,
  ): Promise<Result<Session>> {
    let lastError = domainError("CONFLICT", "Session was modified concurrently.");
    for (let attempt = 0; attempt < 2; attempt++) {
      const sessionResult = await this.sessions.findById(sessionId);
      if (sessionResult.error) return sessionResult;
      if (!sessionResult.data) return err(domainError("NOT_FOUND", "Session not found."));
      const session = sessionResult.data;

      const remaining = { ...session.pendingExecutions };
      delete remaining[correlationId];

      const updated = await this.sessions.update(sessionId, {
        ...extra,
        pendingExecutions: remaining,
        expectedVersion: session.version,
      });
      if (!updated.error) return updated;
      if (updated.error.code !== "CONFLICT") return updated;
      lastError = updated.error;
    }
    return err(lastError);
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
  private async persistStepOutput(flowId: string, input: ApplyAutoNodeResultInput): Promise<void> {
    const nodeResult = await this.flowNodes.findById(input.nodeId);
    if (nodeResult.error || !nodeResult.data) return;

    const config = nodeResult.data.config as unknown as AutoNodeConfig;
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
    session: Session,
    nodeId: string,
    correlationId: string,
  ): Promise<Result<ApplyAutoNodeResultOutput>> {
    const { id: sessionId, currentNodeId } = session;
    const edgesResult = await this.flowEdges.listByFlow(session.flowId);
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

    // An auto callback cannot make an AI branch choice, so a fork is parked for a
    // person rather than guessed. Clearing the pending entry alone would leave the
    // finished step looking unstarted, and it would be run again.
    if (outgoing.length > 1) {
      const isCurrentStep = currentNodeId === nodeId;
      const parked = await this.commit(
        sessionId,
        correlationId,
        isCurrentStep ? { awaitingConfirmationNodeId: nodeId } : {},
      );
      if (parked.error) return parked;
      if (isCurrentStep && isUnattendedOrigin(session.origin)) {
        this.alert({ kind: "awaiting_person", session: parked.data, stepName: await this.stepName(nodeId), nodeId });
      }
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
