import {
  buildBranchDescriptors,
  ok,
  type FlowEdge,
  type FlowNode,
  type Result,
  type Session,
  type SessionMessage,
} from "@wayfinder/domain";
import { branchChoiceSchema } from "@wayfinder/shared";
import type { getContainer } from "#api/lib/container";
import { toBranchChoiceMessages } from "./branch-choice-messages";
import { findMilestoneMessage, generatesDocument } from "./document-generation-job-stages";
import { startDocumentGenerationJob } from "./document-generation-jobs";

type Container = ReturnType<typeof getContainer>;

// Lives in lib/chat rather than under app/api/.../stream because it is called
// from the tRPC session router; the previous location put a route-directory
// symbol into a non-HTTP layer (E16 in the code-quality phase).

// Recomputes the branch choice for a forked confirmation step at Proceed time,
// because the operator may have chatted further since the threshold was reached
// (ADR-026). Returns null for a single edge or when the model cannot decide.
async function recomputeBranchChoice(
  container: Container,
  session: Session,
  nodes: FlowNode[],
  edges: FlowEdge[],
  messages: SessionMessage[],
): Promise<string | null> {
  const outgoingEdges = edges.filter((e) => e.fromNodeId === session.currentNodeId);
  if (outgoingEdges.length <= 1) return null;

  const branchNodes = buildBranchDescriptors(nodes, outgoingEdges);

  const branchPromptResult = container.services.sessionAgent.buildBranchChoicePrompt({
    branchNodes,
  });
  if (branchPromptResult.error) return null;

  const aiConfig = await container.runtimeConfig.getAiConfig();
  const branchingModelName = aiConfig.models.branching;

  const coreMessages = toBranchChoiceMessages(messages);

  const branchResult = await container.services.llm.generateObject<{ branchChoice?: string }>({
    purpose: "chat-branch-choice",
    userId: session.userId,
    flowId: session.flowId,
    sessionId: session.id,
    model: branchingModelName,
    schema: branchChoiceSchema,
    system: branchPromptResult.data,
    messages: coreMessages,
  });
  if (branchResult.error) return null;

  return branchResult.data.object.branchChoice ?? null;
}

interface QueueAdvanceSideEffectsInput {
  container: Container;
  session: Session;
  completedNode: FlowNode;
  newNodeId: string | null;
  messages: SessionMessage[];
  confirmedByUserId: string;
  isAdmin: boolean;
}

// Generating the completed step's document can take minutes on a large template,
// and a proxy in front of the app often ends a request silent for 60 seconds, so
// Proceed answers first. The work is queued as a durable job rather than held in
// this process's memory, so a restart or a frozen Lambda leaves it for the
// scheduler tick instead of a document stuck on "generating".
async function queueAdvanceSideEffects(input: QueueAdvanceSideEffectsInput): Promise<void> {
  const { container, session, completedNode, newNodeId, messages, confirmedByUserId, isAdmin } = input;
  const milestone = findMilestoneMessage(messages, completedNode.id);
  if (!milestone) return;

  // Shown as generating at once, not only when the job starts (on Lambda, the next tick).
  const documentStep = generatesDocument(completedNode);
  if (documentStep) {
    await container.repos.sessionMessages.updateDocumentStatus(milestone.id, "pending").catch(() => undefined);
  }
  const queued = await container.repos.documentGenerationJobs.enqueue({
    sessionId: session.id,
    messageId: milestone.id,
    completedNodeId: completedNode.id,
    newNodeId,
    actorId: confirmedByUserId,
    actorIsAdmin: isAdmin,
  });
  if (queued.error) {
    if (documentStep) {
      await container.repos.sessionMessages.updateDocumentStatus(milestone.id, "failed").catch(() => undefined);
    }
    await container.services.errorLogger.log({
      level: "error",
      message: `Could not queue the document after Proceed: ${queued.error.message}`,
      stack: queued.error.cause instanceof Error ? (queued.error.cause.stack ?? null) : null,
      page: "lib/chat/confirm-step",
      metadata: { sessionId: session.id, completedNodeId: completedNode.id },
    });
    return;
  }
  startDocumentGenerationJob(container, queued.data);
}

export interface ConfirmStepInput {
  container: Container;
  session: Session;
  nodes: FlowNode[];
  edges: FlowEdge[];
  messages: SessionMessage[];
  confirmedByUserId: string;
  isAdmin: boolean;
}

export interface ConfirmStepResult {
  advanced: boolean;
  // A forked step whose branch could not be resolved — the UI opens the manual
  // branch-override path instead of silently failing.
  needsManualBranch: boolean;
  newNodeId: string | null;
}

// Orchestrates an operator Proceed: recompute the branch for a fork, run the
// ConfirmStepAdvance use-case, then queue the shared advance side effects so the
// outcome matches auto-advance (ADR-026).
export async function confirmStep(input: ConfirmStepInput): Promise<Result<ConfirmStepResult>> {
  const { container, session, nodes, edges, messages, confirmedByUserId, isAdmin } = input;

  const completedNode = nodes.find((node) => node.id === session.currentNodeId);
  if (!session.currentNodeId || !completedNode) {
    return ok({ advanced: false, needsManualBranch: false, newNodeId: null });
  }

  const branchChoice = await recomputeBranchChoice(container, session, nodes, edges, messages);

  const advanceResult = await container.useCases.confirmStepAdvance.execute({
    sessionId: session.id,
    nodeId: session.currentNodeId,
    branchChoice,
    confirmedByUserId,
  });
  if (advanceResult.error) return advanceResult;

  const { advanced, newNodeId, needsManualBranch } = advanceResult.data;
  if (!advanced) {
    return ok({ advanced, needsManualBranch, newNodeId });
  }

  await queueAdvanceSideEffects({ container, session, completedNode, newNodeId, messages, confirmedByUserId, isAdmin });

  return ok({ advanced, needsManualBranch, newNodeId });
}
