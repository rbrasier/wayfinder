import {
  buildBranchDescriptors,
  ok,
  type Flow,
  type FlowEdge,
  type FlowNode,
  type Result,
  type Session,
  type SessionMessage,
} from "@wayfinder/domain";
import { branchChoiceSchema } from "@wayfinder/shared";
import type { getContainer } from "@/lib/container";
import {
  applyAdvanceSideEffects,
  buildGatheredContext,
} from "@/app/api/chat/[sessionId]/stream/turn-helpers";
import { toBranchChoiceMessages } from "./branch-choice-messages";
import { runInBackground } from "./run-in-background";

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

export interface ConfirmStepInput {
  container: Container;
  session: Session;
  flow: Flow;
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
// ConfirmStepAdvance use-case, then fire the shared advance side effects so the
// outcome matches auto-advance (ADR-026).
export async function confirmStep(input: ConfirmStepInput): Promise<Result<ConfirmStepResult>> {
  const { container, session, flow, nodes, edges, messages, confirmedByUserId, isAdmin } = input;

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

  const orgSettingResult = await container.repos.systemSettings.get("organisation_name");
  const organisationName = orgSettingResult.error ? null : (orgSettingResult.data?.value ?? null);

  const globalInstructionsResult = await container.repos.systemSettings.get("global_prompt");
  const globalInstructions = globalInstructionsResult.error
    ? null
    : (globalInstructionsResult.data?.value ?? null);

  const userResult = await container.repos.users.findById(confirmedByUserId);
  const userProfile =
    userResult.error || !userResult.data
      ? null
      : { name: userResult.data.name, role: userResult.data.role, team: userResult.data.team };

  const aiConfig = await container.runtimeConfig.getAiConfig();

  // Generating the completed step's document can take minutes on a large
  // template, and a proxy or CDN in front of the app often ends a
  // request that is silent for 60 seconds, so Proceed answered with a 504 while
  // the work carried on. The
  // session has already advanced; the milestone message is marked pending and
  // the client picks the document up from the session events when it lands.
  runInBackground(
    () =>
      applyAdvanceSideEffects({
        container,
        session: advanceResult.data.session,
        flow,
        nodes,
        completedNode,
        newNodeId,
        fallbackMessages: messages,
        gatheredContext: buildGatheredContext(messages),
        organisationName,
        userProfile,
        userId: confirmedByUserId,
        isAdmin,
        modelName: aiConfig.models.branching,
        globalInstructions,
      }),
    (error) =>
      container.services.errorLogger.log({
        level: "error",
        message: "Advance side effects failed after Proceed",
        stack: error.stack ?? null,
        page: "lib/chat/confirm-step",
        metadata: {
          sessionId: advanceResult.data.session.id,
          completedNodeId: completedNode.id,
          error: error.message,
        },
      }),
  );

  return ok({ advanced, needsManualBranch, newNodeId });
}
