import {
  domainError,
  err,
  nearestEditableNodeId,
  changesRequestedTargetOf,
  ok,
  type Approval,
  type ApprovalDecision,
  type ApprovalNodeConfig,
  type CompletedStep,
  type FlowNode,
  type FlowNodeType,
  type IFlowEdgeRepository,
  type IFlowNodeRepository,
  type ISessionMessageRepository,
  type ISessionRepository,
  type ISessionStepOutputRepository,
  type Result,
  type TransactionalRepositories,
} from "@wayfinder/domain";
import type { DecideApprovalOutput } from "./decide-approval";

// A committed decision plus how the chat and notification side effects should
// describe it. Produced inside the transaction, consumed after it commits.
export interface DecisionEffect {
  output: DecideApprovalOutput;
  routedBack: boolean;
  // Set when a change request could not resolve a step to return to. The
  // decision still stands and the session is held, not cancelled — the message
  // tells the operator why nothing moved.
  routingError?: string;
}

export const flowNodesOf = async (
  flowNodes: IFlowNodeRepository | undefined,
  flowId: string,
): Promise<FlowNode[]> => {
  if (!flowNodes) return [];
  const result = await flowNodes.listByFlow(flowId);
  return result.error ? [] : result.data;
};

// Where the session goes once a decision has been recorded: along its outgoing
// edge on approval, back to a step an operator can change on a change request,
// or held when there is nowhere to go. Runs inside the decision's transaction.
export class DecisionRouting {
  constructor(
    private readonly sessions: ISessionRepository,
    private readonly flowEdges: IFlowEdgeRepository,
    private readonly sessionStepOutputs: ISessionStepOutputRepository,
    private readonly messages?: ISessionMessageRepository,
    private readonly flowNodes?: IFlowNodeRepository,
  ) {}

  // `changes_requested` always routes back; `rejected` routes back only when the
  // approver chose to. Cancelling is reachable from exactly one place — an
  // explicit reject-and-close — because a session that cannot resolve a return
  // target has a routing gap, and turning a routing gap into data loss is what
  // this method used to do (ADR-044 §3).
  async routeBackOrCancel(
    repositories: TransactionalRepositories,
    approval: Approval,
    input: { decision: ApprovalDecision; routeBack?: boolean },
  ): Promise<Result<DecisionEffect>> {
    const sessionResult = await this.sessions.findById(approval.sessionId);
    if (sessionResult.error) return sessionResult;
    const session = sessionResult.data;
    if (!session) {
      return err(domainError("NOT_FOUND", `Session ${approval.sessionId} not found.`));
    }

    const shouldRouteBack = input.decision === "changes_requested" || input.routeBack === true;
    if (!shouldRouteBack) {
      const cancelled = await repositories.sessions.update(session.id, { status: "cancelled" });
      if (cancelled.error) return cancelled;
      return ok({
        output: { approval, advanced: false, newNodeId: null, sessionCompleted: true },
        routedBack: false,
      });
    }

    const targetNodeId = await this.returnTarget(approval);
    if (!targetNodeId) {
      // Held, not cancelled. The session stays on the approval node with the
      // problem named in the thread, so an author can fix the flow and the work
      // survives.
      return ok({
        output: { approval, advanced: false, newNodeId: null, sessionCompleted: false },
        routedBack: true,
        routingError:
          "The approver asked for changes, but this approval step has no step to return to. Set \"On changes requested, return to\" on the approval step.",
      });
    }

    const moved = await repositories.sessions.update(session.id, {
      currentNodeId: targetNodeId,
      // Records the approval node that sent the work back, rather than null.
      // The checkpoint keeps describing the last real transition, so a second
      // change request has a coherent graph to reason about (ADR-044 §4).
      graphCheckpoint: { currentNodeId: targetNodeId, advancedFrom: approval.nodeId },
    });
    if (moved.error) return moved;
    return ok({
      output: { approval, advanced: true, newNodeId: targetNodeId, sessionCompleted: false },
      routedBack: true,
    });
  }

  // Where work resumes: the step the author named, or the nearest prior step an
  // operator can actually change. Never `advancedFrom` — with two approvals in
  // sequence that names the previous *approval*, a node with nothing to edit.
  private async returnTarget(approval: Approval): Promise<string | null> {
    const nodes = await flowNodesOf(this.flowNodes, approval.flowId);
    const config = (nodes.find((node) => node.id === approval.nodeId)?.config ??
      {}) as unknown as ApprovalNodeConfig;
    const target = changesRequestedTargetOf(config);

    if (target.kind === "step") {
      // A named node that has since been deleted resolves to nothing, which
      // holds the session rather than routing it somewhere arbitrary.
      return nodes.some((node) => node.id === target.nodeId) ? target.nodeId : null;
    }

    const completed = await this.completedSteps(approval.sessionId);
    const nodeTypes = new Map<string, FlowNodeType>(nodes.map((node) => [node.id, node.type]));
    return nearestEditableNodeId(completed, nodeTypes, approval.nodeId);
  }

  // The same taken-path input the subject resolver uses, so "last completed
  // step" and `nearest_editable` cannot come to disagree about what ran.
  private async completedSteps(sessionId: string): Promise<CompletedStep[]> {
    const outputs = await this.sessionStepOutputs.listBySession(sessionId);
    const fromOutputs = outputs.error
      ? []
      : outputs.data.map((output) => ({ nodeId: output.nodeId, createdAt: output.createdAt }));

    if (!this.messages) return fromOutputs;
    const messages = await this.messages.listBySession(sessionId);
    if (messages.error) return fromOutputs;

    return [
      ...fromOutputs,
      ...messages.data
        .filter((message) => message.stepNodeId)
        .map((message) => ({ nodeId: message.stepNodeId!, createdAt: message.createdAt })),
    ];
  }

  async advance(
    repositories: TransactionalRepositories,
    approval: Approval,
  ): Promise<Result<DecisionEffect>> {
    const sessionResult = await this.sessions.findById(approval.sessionId);
    if (sessionResult.error) return sessionResult;
    const session = sessionResult.data;
    if (!session) {
      return err(domainError("NOT_FOUND", `Session ${approval.sessionId} not found.`));
    }

    const edgesResult = await this.flowEdges.listByFlow(approval.flowId);
    if (edgesResult.error) return edgesResult;
    const outgoing = edgesResult.data.filter((edge) => edge.fromNodeId === approval.nodeId);

    if (outgoing.length === 0) {
      const completed = await repositories.sessions.update(session.id, { status: "complete" });
      if (completed.error) return completed;
      return ok({
        output: { approval, advanced: true, newNodeId: null, sessionCompleted: true },
        routedBack: false,
      });
    }

    // A fork after an approval cannot be auto-chosen; the session parks at the
    // node for the operator to pick a branch, mirroring the other advance paths.
    if (outgoing.length > 1) {
      return ok({
        output: { approval, advanced: false, newNodeId: null, sessionCompleted: false },
        routedBack: false,
      });
    }

    const newNodeId = outgoing[0]!.toNodeId;
    const moved = await repositories.sessions.update(session.id, {
      currentNodeId: newNodeId,
      graphCheckpoint: { currentNodeId: newNodeId, advancedFrom: approval.nodeId },
    });
    if (moved.error) return moved;
    return ok({
      output: { approval, advanced: true, newNodeId, sessionCompleted: false },
      routedBack: false,
    });
  }
}
