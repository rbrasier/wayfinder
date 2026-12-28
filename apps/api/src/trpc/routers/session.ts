import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { isSessionInviteValid, issueSessionInvite } from "@wayfinder/adapters";
import { groupIdsForMemberships, isFlowDiscoverableBy } from "@wayfinder/domain";
import type { Flow, Session, SessionListSummary } from "@wayfinder/domain";
import type { Container } from "#api/lib/container";
import {
  authenticatedProcedure,
  canOversee,
  oversightProcedure,
  permissionProcedure,
  router,
  type TrpcContext,
} from "../trpc";
import { toTrpcError } from "../trpc-errors";
import { orderStepIds } from "#api/lib/step-order";
import { buildCompletedStepData } from "#api/lib/step-data";
import { confirmStep } from "#api/lib/chat/confirm-step";
import { MAX_ESTIMATE_MINUTES } from "@wayfinder/application";

const COMPLETE_CONFIDENCE_THRESHOLD = 90;

// Maps each of the given user ids to their organisation id (or omits them when
// unaffiliated), in a single batch lookup. Backs the `organisation` visibility
// owner-join (ADR-038) without a per-flow query or a denormalised column.
const resolveOwnerOrganisations = async (
  container: Container,
  ownerUserIds: string[],
  viewerUserId: string,
): Promise<Map<string, string | null>> => {
  const uniqueIds = [...new Set([...ownerUserIds, viewerUserId])];
  const map = new Map<string, string | null>();
  if (uniqueIds.length === 0) return map;
  const usersResult = await container.repos.users.findByIds(uniqueIds);
  if (usersResult.error) return map;
  for (const user of usersResult.data) {
    map.set(user.id, user.organisationId);
  }
  return map;
};

type SignedInContext = TrpcContext & { userId: string };

// The flows, out of those given, that their visibility opens to the caller.
const filterDiscoverableFlows = async (ctx: SignedInContext, flows: Flow[]): Promise<Flow[]> => {
  // Resolve the viewer's groups per request so a group-visible flow appears the
  // moment they join and disappears the moment they are removed (ADR-036).
  const groupContext = await ctx.container.useCases.resolveGroupAuthorization.execute(
    ctx.userId,
    ctx.isAdmin,
  );
  const viewerGroupIds = groupContext.error
    ? []
    : groupIdsForMemberships(groupContext.data.memberships);

  // Resolve the viewer's and each owner's organisation (the owner-join,
  // ADR-038) so an organisation-visible flow is discoverable exactly to users
  // who share its owner's organisation. Batched into one user lookup.
  const organisationByUserId = await resolveOwnerOrganisations(
    ctx.container,
    flows.map((flow) => flow.ownerUserId),
    ctx.userId,
  );
  const viewerOrganisationId = organisationByUserId.get(ctx.userId) ?? null;

  return flows.filter((flow) =>
    isFlowDiscoverableBy(flow.visibility, {
      ownerUserId: flow.ownerUserId,
      viewerUserId: ctx.userId,
      viewerGroupIds,
      ownerOrganisationId: organisationByUserId.get(flow.ownerUserId) ?? null,
      viewerOrganisationId,
      viewerIsAdmin: ctx.isAdmin,
    }),
  );
};

// Starting a chat needs the flow to be open to the caller. Someone the owner has
// named on the flow, or who may open any flow, does not depend on its visibility.
const mayStartFlow = async (ctx: SignedInContext, flow: Flow): Promise<boolean> => {
  if (canOversee(ctx)) return true;
  if (flow.permissions.some((permission) => permission.userId === ctx.userId)) return true;
  return (await filterDiscoverableFlows(ctx, [flow])).length > 0;
};

// Keyset page request for the paginated list endpoints. `limit` is clamped to a
// sane range here; the adapter clamps again to a hard maximum. `cursor` is the
// opaque `nextCursor` from the previous page — null/absent means the first page.
export const sessionListPageInputSchema = z.object({
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().nullish(),
});

export type SessionListEntry = Session & {
  lastMessage: string | null;
  stepInfo: {
    currentIndex: number;
    totalSteps: number;
    completedSteps: number;
    currentConfidence: number;
    // A never-done step has no completion to measure, so the list card renders
    // the step counter and status badge without a progress bar or percentage.
    currentStepNeverDone: boolean;
  } | null;
};

// The ordered step ids of a flow, plus the subset that never complete.
export interface SessionListGraph {
  nodeIds: string[];
  neverDoneNodeIds?: readonly string[];
}

// Pure list-row shaping shared by `list` and `listPage`: given a session, its
// flow's ordered node ids, and the pre-aggregated message summary, derive the
// step progress the card renders. Kept side-effect-free so both the full-list
// and paginated procedures produce identical rows.
export function buildSessionListEntry(
  session: Session,
  graph: SessionListGraph | undefined,
  summary: SessionListSummary | undefined,
): SessionListEntry {
  if (!graph || graph.nodeIds.length === 0) {
    return { ...session, lastMessage: null, stepInfo: null };
  }

  const totalSteps = graph.nodeIds.length;
  const currentIndex = session.currentNodeId ? graph.nodeIds.indexOf(session.currentNodeId) : -1;

  const lastMessage = summary?.lastAssistantContent ?? null;
  const bestConfidenceByStep = summary?.bestConfidenceByStep ?? {};

  let completedSteps = 0;
  for (const [nodeId, confidence] of Object.entries(bestConfidenceByStep)) {
    if (confidence >= COMPLETE_CONFIDENCE_THRESHOLD && nodeId !== session.currentNodeId) {
      completedSteps++;
    }
  }
  if (session.status === "complete") completedSteps = totalSteps;

  const currentConfidence =
    session.status === "complete"
      ? 0
      : session.currentNodeId
        ? bestConfidenceByStep[session.currentNodeId] ?? 0
        : 0;

  const currentStepNeverDone =
    session.status !== "complete" &&
    session.currentNodeId !== null &&
    (graph.neverDoneNodeIds ?? []).includes(session.currentNodeId);

  return {
    ...session,
    lastMessage,
    stepInfo: {
      currentIndex: currentIndex >= 0 ? currentIndex + 1 : 0,
      totalSteps,
      completedSteps,
      currentConfidence,
      currentStepNeverDone,
    },
  };
}

// Enriches a batch of sessions with per-flow step ordering and per-session
// message summaries in a fixed number of queries, regardless of batch size
// (scaling wall #1). Shared by the full-list and paginated procedures.
async function enrichSessions(
  container: Container,
  sessions: Session[],
): Promise<SessionListEntry[]> {
  const flowIds = Array.from(new Set(sessions.map((session) => session.flowId)));

  const flowGraphs = new Map<string, SessionListGraph>();
  await Promise.all(
    flowIds.map(async (flowId) => {
      const [nodesResult, edgesResult] = await Promise.all([
        container.repos.flowNodes.listByFlow(flowId),
        container.repos.flowEdges.listByFlow(flowId),
      ]);
      if (nodesResult.error || edgesResult.error) {
        flowGraphs.set(flowId, { nodeIds: [] });
        return;
      }
      const nodes = nodesResult.data.map((node) => ({ id: node.id, positionX: node.positionX }));
      const edges = edgesResult.data.map((edge) => ({
        fromNodeId: edge.fromNodeId,
        toNodeId: edge.toNodeId,
      }));
      const neverDoneNodeIds = nodesResult.data
        .filter((node) => (node.config as Record<string, unknown> | null)?.["neverDone"] === true)
        .map((node) => node.id);
      flowGraphs.set(flowId, { nodeIds: orderStepIds(nodes, edges), neverDoneNodeIds });
    }),
  );

  const summariesResult = await container.repos.sessionMessages.summariseForSessionList(
    sessions.map((session) => session.id),
  );
  const summaryBySession = new Map(
    (summariesResult.error ? [] : summariesResult.data).map(
      (summary) => [summary.sessionId, summary] as const,
    ),
  );

  return sessions.map((session) =>
    buildSessionListEntry(session, flowGraphs.get(session.flowId), summaryBySession.get(session.id)),
  );
}

// An approver who is not the session owner may still open the session read-only
// to see what they are signing off on. Matches by user id and by email so an
// approval assigned before the recipient had an account is honoured (ADR-018).
async function viewerIsSessionApprover(
  container: Container,
  userId: string,
  sessionId: string,
): Promise<boolean> {
  const approvalsResult = await container.repos.approvals.listBySession(sessionId);
  if (approvalsResult.error) return false;
  const userResult = await container.repos.users.findById(userId);
  const email = userResult.error ? null : userResult.data?.email ?? null;
  return approvalsResult.data.some(
    (approval) =>
      approval.approverUserId === userId ||
      (email !== null && approval.approverEmail === email),
  );
}

export const sessionRouter = router({
  list: authenticatedProcedure.query(async ({ ctx }) => {
    const result = await ctx.container.useCases.listSessions.execute(ctx.userId);
    if (result.error) throw toTrpcError(result.error);
    return enrichSessions(ctx.container, result.data);
  }),

  // Keyset-paginated counterpart of `list`. Same enriched rows, one page at a
  // time; the client threads `nextCursor` back to fetch older sessions. Additive
  // — `list` stays for callers that want the whole set.
  listPage: authenticatedProcedure
    .input(sessionListPageInputSchema)
    .query(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.listSessionsPage.execute(ctx.userId, {
        limit: input.limit,
        cursor: input.cursor ?? undefined,
      });
      if (result.error) throw toTrpcError(result.error);
      const items = await enrichSessions(ctx.container, result.data.items);
      return { items, nextCursor: result.data.nextCursor };
    }),

  listAll: oversightProcedure.query(async ({ ctx }) => {
    const result = await ctx.container.useCases.listAllSessions.execute();
    if (result.error) throw toTrpcError(result.error);
    return result.data;
  }),

  // Keyset-paginated counterpart of `listAll` for the admin table. Returns bare
  // sessions (the admin view joins users/flows client-side), one page at a time.
  listAllPage: oversightProcedure
    .input(sessionListPageInputSchema)
    .query(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.listAllSessionsPage.execute({
        limit: input.limit,
        cursor: input.cursor ?? undefined,
      });
      if (result.error) throw toTrpcError(result.error);
      return { items: result.data.items, nextCursor: result.data.nextCursor };
    }),

  get: authenticatedProcedure
    .input(z.object({ sessionId: z.string().guid(), invite: z.string().max(200).optional() }))
    .query(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.getSession.execute(input.sessionId);
      if (result.error) throw toTrpcError(result.error);
      if (!result.data) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found." });

      const { session, flow, messages } = result.data;
      const inviteSecret = ctx.container.env.BETTER_AUTH_SECRET;
      const now = new Date();

      // Authorise against participant rows, not knowledge of the URL (scaling
      // wall #11). Opening a Collaborate link with a valid invite enrols a
      // flow-visible visitor as a collaborator; the server-computed role decides
      // read-only. The approver read grant (ADR-018) is only computed for
      // non-owners so owners never pay the approvals lookup on a poll.
      const isOwnerOrAdmin = canOversee(ctx) || session.userId === ctx.userId;
      const isApprover = isOwnerOrAdmin
        ? false
        : await viewerIsSessionApprover(ctx.container, ctx.userId, session.id);
      const accessResult = await ctx.container.useCases.resolveSessionAccess.execute({
        session,
        flow,
        userId: ctx.userId,
        isAdmin: canOversee(ctx),
        isApprover,
        hasInvite:
          input.invite !== undefined &&
          isSessionInviteValid(input.invite, session.id, now, inviteSecret),
      });
      if (accessResult.error) throw toTrpcError(accessResult.error);
      const readOnly = accessResult.data.readOnly;

      const senderIds = new Set<string>([session.userId]);
      for (const message of messages) {
        if (message.senderUserId) senderIds.add(message.senderUserId);
      }
      // One IN query instead of one findById per participant per poll
      // (scaling wall #6).
      const usersResult = await ctx.container.repos.users.findByIds([...senderIds]);
      const namesById = new Map(
        (usersResult.error ? [] : usersResult.data).map((user) => [user.id, user.name] as const),
      );
      const participants = [...senderIds].map((id) => ({
        id,
        name: namesById.get(id) ?? null,
      }));

      // Only whoever may also revoke a collaborator can invite one.
      const collaborateInvite = isOwnerOrAdmin
        ? issueSessionInvite(session.id, now, inviteSecret)
        : null;
      return { ...result.data, participants, readOnly, collaborateInvite };
    }),

  revokeParticipant: authenticatedProcedure
    .input(z.object({ sessionId: z.string().guid(), participantUserId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const sessionResult = await ctx.container.useCases.getSession.execute(input.sessionId);
      if (sessionResult.error) throw toTrpcError(sessionResult.error);
      if (!sessionResult.data) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found." });
      // Only the session owner or an admin may revoke a collaborator's send
      // access; the revoke downgrades them to viewer so their next send is 403.
      if (!canOversee(ctx) && sessionResult.data.session.userId !== ctx.userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied." });
      }
      const result = await ctx.container.useCases.revokeSessionParticipant.execute({
        sessionId: input.sessionId,
        participantUserId: input.participantUserId,
        revokedByUserId: ctx.userId,
      });
      if (result.error) throw toTrpcError(result.error);
      void ctx.container.services.sessionEvents.publish(input.sessionId, { type: "session.updated" });
      return { ok: true as const };
    }),

  stepData: authenticatedProcedure
    .input(z.object({ sessionId: z.string().guid() }))
    .query(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.getSession.execute(input.sessionId);
      if (result.error) throw toTrpcError(result.error);
      if (!result.data) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found." });

      const { session, messages, nodes, edges } = result.data;
      if (!canOversee(ctx) && session.userId !== ctx.userId) {
        const isApprover = await viewerIsSessionApprover(ctx.container, ctx.userId, session.id);
        if (!isApprover) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Access denied." });
        }
      }

      const outputsResult = await ctx.container.repos.sessionStepOutputs.listBySession(input.sessionId);
      const outputs = outputsResult.error ? [] : outputsResult.data;

      return buildCompletedStepData({
        currentNodeId: session.currentNodeId,
        messages,
        nodes,
        edges,
        outputs,
      });
    }),

  // Ephemeral typing presence over the event bus (scaling wall #2): no DB row,
  // no heartbeat poll. Each keystroke burst publishes a transient `typing` event
  // that every other open window's EventSource receives. The name is resolved
  // client-side from the participant list.
  emitTyping: authenticatedProcedure
    .input(z.object({ sessionId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.container.services.sessionEvents.publish(input.sessionId, {
        type: "typing",
        userId: ctx.userId,
        userName: null,
      });
      return { ok: true as const };
    }),

  create: permissionProcedure("chat:create")
    .input(z.object({ flowId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const flowResult = await ctx.container.repos.flows.findById(input.flowId);
      if (flowResult.error) throw toTrpcError(flowResult.error);
      // The same answer as a flow that does not exist, so ids cannot be probed.
      if (!flowResult.data || !(await mayStartFlow(ctx, flowResult.data))) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Flow not found." });
      }

      const result = await ctx.container.useCases.startSession.execute({
        flowId: input.flowId,
        userId: ctx.userId,
      });
      if (result.error) throw toTrpcError(result.error);
      return result.data;
    }),

  listPublishedFlows: authenticatedProcedure.query(async ({ ctx }) => {
    const result = await ctx.container.useCases.listFlows.execute();
    if (result.error) throw toTrpcError(result.error);
    return filterDiscoverableFlows(
      ctx,
      result.data.filter((flow) => flow.status === "published"),
    );
  }),

  rename: authenticatedProcedure
    .input(z.object({ sessionId: z.string().guid(), title: z.string().min(1).max(200) }))
    .mutation(async ({ ctx, input }) => {
      const sessionResult = await ctx.container.useCases.getSession.execute(input.sessionId);
      if (sessionResult.error) throw toTrpcError(sessionResult.error);
      if (!sessionResult.data) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found." });
      if (!canOversee(ctx) && sessionResult.data.session.userId !== ctx.userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied." });
      }
      const result = await ctx.container.repos.sessions.update(input.sessionId, { title: input.title });
      if (result.error) throw toTrpcError(result.error);
      void ctx.container.services.sessionEvents.publish(input.sessionId, { type: "session.updated" });
      return result.data;
    }),

  close: authenticatedProcedure
    .input(z.object({ sessionId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const sessionResult = await ctx.container.useCases.getSession.execute(input.sessionId);
      if (sessionResult.error) throw toTrpcError(sessionResult.error);
      if (!sessionResult.data) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found." });
      if (!canOversee(ctx) && sessionResult.data.session.userId !== ctx.userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied." });
      }
      const result = await ctx.container.repos.sessions.update(input.sessionId, { status: "abandoned" });
      if (result.error) throw toTrpcError(result.error);
      void ctx.container.services.sessionEvents.publish(input.sessionId, { type: "session.updated" });
      return result.data;
    }),

  overrideBranch: authenticatedProcedure
    .input(z.object({ sessionId: z.string().guid(), targetNodeId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const sessionResult = await ctx.container.useCases.getSession.execute(input.sessionId);
      if (sessionResult.error) throw toTrpcError(sessionResult.error);
      if (!sessionResult.data) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found." });
      if (!canOversee(ctx) && sessionResult.data.session.userId !== ctx.userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied." });
      }
      const result = await ctx.container.useCases.overrideBranch.execute({
        sessionId: input.sessionId,
        targetNodeId: input.targetNodeId,
      });
      if (result.error) throw toTrpcError(result.error);
      void ctx.container.services.sessionEvents.publish(input.sessionId, { type: "session.updated" });
      return result.data;
    }),

  // Sends the chat back to a fork it already passed and down a different branch.
  // Distinct from `overrideBranch`, which can only pick a branch leaving the node
  // the session is parked on. The resolved definition is passed through so the
  // fork is validated against the flow version the operator was shown (ADR-015),
  // not the live rows.
  rewindToFork: authenticatedProcedure
    .input(
      z.object({
        sessionId: z.string().guid(),
        forkNodeId: z.string().guid(),
        targetNodeId: z.string().guid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const sessionResult = await ctx.container.useCases.getSession.execute(input.sessionId);
      if (sessionResult.error) throw toTrpcError(sessionResult.error);
      if (!sessionResult.data) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found." });
      // Owner or admin only — this rejects read-only shared participants, the
      // same authorisation `confirmStep` applies.
      if (!canOversee(ctx) && sessionResult.data.session.userId !== ctx.userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied." });
      }

      const result = await ctx.container.useCases.rewindToFork.execute({
        sessionId: input.sessionId,
        forkNodeId: input.forkNodeId,
        targetNodeId: input.targetNodeId,
        nodes: sessionResult.data.nodes,
        edges: sessionResult.data.edges,
      });
      if (result.error) throw toTrpcError(result.error);
      void ctx.container.services.sessionEvents.publish(input.sessionId, { type: "session.updated" });
      return result.data;
    }),

  // The operator's own estimate of how long this case would have taken without
  // Wayfinder. Ownership and terminal-status are re-checked in the use case, so
  // this stays a thin pass-through.
  recordManualEstimate: authenticatedProcedure
    .input(
      z.object({
        sessionId: z.string().guid(),
        minutes: z.number().int().positive().max(MAX_ESTIMATE_MINUTES),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.recordManualEstimate.execute({
        sessionId: input.sessionId,
        userId: ctx.userId,
        minutes: input.minutes,
      });
      if (result.error) throw toTrpcError(result.error);
      return { success: true };
    }),

  confirmStep: authenticatedProcedure
    .input(z.object({ sessionId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const sessionResult = await ctx.container.useCases.getSession.execute(input.sessionId);
      if (sessionResult.error) throw toTrpcError(sessionResult.error);
      if (!sessionResult.data) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found." });

      const { session, nodes, edges, messages } = sessionResult.data;
      // Only the originator (or an admin) may confirm — this rejects read-only
      // shared participants, mirroring overrideBranch's authorisation.
      if (!canOversee(ctx) && session.userId !== ctx.userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied." });
      }

      const result = await confirmStep({
        container: ctx.container,
        session,
        nodes,
        edges,
        messages,
        confirmedByUserId: ctx.userId,
        isAdmin: ctx.isAdmin,
      });
      if (result.error) throw toTrpcError(result.error);
      void ctx.container.services.sessionEvents.publish(input.sessionId, { type: "session.updated" });
      return result.data;
    }),
});
