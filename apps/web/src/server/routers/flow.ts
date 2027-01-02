import { groupIdsForMemberships, normaliseOutputType, validateStructuredFieldSet } from "@wayfinder/domain";
import type { TemplateField } from "@wayfinder/domain";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { Container } from "@/lib/container";
import {
  authenticatedProcedure,
  canOversee,
  oversightProcedure,
  permissionProcedure,
  router,
  type TrpcContext,
} from "../trpc";
import { automationStepRejection } from "./automation-step-guard";
import { toTrpcError } from "../trpc-errors";
import { requireFeatureForCaller } from "../feature-gates";

const flowIdInput = z.object({ flowId: z.string().guid() });

// A structured step must not carry a `section` field — it is a document-only
// concept (ADR-038 §5). The client already blocks it; this re-enforces the same
// rule server-side so a crafted request cannot persist an invalid field set.
const assertValidStructuredConfig = (config: Record<string, unknown> | undefined): void => {
  if (!config || normaliseOutputType(config.outputType as string | null | undefined) !== "structured") {
    return;
  }
  const fields = Array.isArray(config.structuredFields)
    ? (config.structuredFields as TemplateField[])
    : [];
  const validation = validateStructuredFieldSet(fields);
  if (validation.error) throw toTrpcError(validation.error);
};


const assertAutomationStepAllowed = async (
  ctx: TrpcContext,
  type: string | undefined,
  config: Record<string, unknown> | undefined,
): Promise<void> => {
  if (!ctx.userId) throw new TRPCError({ code: "UNAUTHORIZED" });
  const rejection = await automationStepRejection(
    {
      isFeatureEnabledForUser: (userId, key, isAdmin) =>
        ctx.container.useCases.isFeatureEnabledForUser.execute(userId, key, isAdmin),
      getAutomationConfig: () => ctx.container.runtimeConfig.getAutomationConfig(),
      findAgent: (id) => ctx.container.repos.remoteAgents.findById(id),
    },
    ctx.userId,
    ctx.isAdmin,
    type,
    config,
  );
  if (rejection) throw new TRPCError(rejection);
};

export const canEditFlow = async (
  container: Container,
  flowId: string,
  userId: string,
  // True for a Global Admin or an admin:oversight holder (ADR-066 §4).
  canOverride: boolean,
): Promise<boolean> => {
  if (canOverride) return true;
  const result = await container.useCases.getFlowCanvas.execute(flowId);
  if (result.error || !result.data) return false;
  const { flow } = result.data;
  return (
    flow.ownerUserId === userId ||
    flow.permissions.some((p) => p.userId === userId && p.role === "owner")
  );
};

// Every group id the caller belongs to, used to authorise a group-scoped publish
// (a caller may share a flow only with their own groups, ADR-036 §12).
const resolveCallerGroupIds = async (
  container: Container,
  userId: string,
  isAdmin: boolean,
): Promise<string[]> => {
  const context = await container.useCases.resolveGroupAuthorization.execute(userId, isAdmin);
  if (context.error) return [];
  return groupIdsForMemberships(context.data.memberships);
};

// Whether the caller belongs to an organisation, gating a publish with
// `organisation` visibility (ADR-038).
const resolveCallerHasOrganisation = async (
  container: Container,
  userId: string,
): Promise<boolean> => {
  const result = await container.repos.users.findById(userId);
  if (result.error) return false;
  return Boolean(result.data?.organisationId);
};

// Opens/refreshes the published flow's single draft after an edit. Best-effort:
// a versioning hiccup must never break the edit itself, and it no-ops for flows
// that have never been published (nothing to diverge from yet).
const syncDraft = (container: Container, flowId: string): void => {
  void container.useCases.syncFlowDraft.execute(flowId).catch(() => undefined);
};

const nodeRouter = router({
  previewPrompt: authenticatedProcedure
    .input(
      z.object({
        flowId: z.string().guid(),
        aiInstruction: z.string(),
        doneWhen: z.string(),
      }),
    )
    .query(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to view this flow." });
      }

      const canvasResult = await ctx.container.useCases.getFlowCanvas.execute(input.flowId);
      if (canvasResult.error) {
        throw toTrpcError(canvasResult.error);
      }
      if (!canvasResult.data) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Flow not found." });
      }

      const { flow } = canvasResult.data;

      const orgSettingResult = await ctx.container.repos.systemSettings.get("organisation_name");
      const organisationName = orgSettingResult.error ? null : (orgSettingResult.data?.value ?? null);

      const globalInstructionsResult = await ctx.container.repos.systemSettings.get("global_prompt");
      const globalInstructions = globalInstructionsResult.error
        ? null
        : (globalInstructionsResult.data?.value ?? null);

      const promptResult = ctx.container.services.sessionAgent.buildSystemPrompt({
        nodeConfig: {
          aiInstruction: input.aiInstruction,
          doneWhen: input.doneWhen,
          outputType: "conversation_only",
        },
        gatheredContext: "",
        workflowName: flow.name,
        organisationName,
        globalInstructions,
        expertRole: flow.expertRole,
        now: new Date(),
      });

      if (promptResult.error) {
        throw toTrpcError(promptResult.error);
      }

      return { systemPrompt: promptResult.data };
    }),

  create: authenticatedProcedure
    .input(
      z.object({
        flowId: z.string().guid(),
        // Nodes are persisted on type-select with a blank name (v1.36.0); the
        // author names the step afterwards in the config modal. The canvas
        // renders an "Untitled step" fallback while the name is empty.
        name: z.string(),
        colour: z.string().nullable().optional(),
        type: z.enum(["conversational", "auto", "scheduled", "approval", "mcp", "ai_task", "email"]).optional(),
        positionX: z.number(),
        positionY: z.number(),
        config: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
      }
      assertValidStructuredConfig(input.config);
      await assertAutomationStepAllowed(ctx, input.type, input.config);
      const result = await ctx.container.useCases.createFlowNode.execute({
        flowId: input.flowId,
        type: input.type ?? "conversational",
        name: input.name,
        colour: input.colour ?? null,
        positionX: input.positionX,
        positionY: input.positionY,
        config: input.config,
      });
      if (result.error) throw toTrpcError(result.error);
      syncDraft(ctx.container, input.flowId);
      return result.data;
    }),

  update: authenticatedProcedure
    .input(
      z.object({
        nodeId: z.string().guid(),
        flowId: z.string().guid(),
        // Blank names are allowed (v1.36.0) — canvas shows an "Untitled step" fallback.
        name: z.string().optional(),
        colour: z.string().nullable().optional(),
        type: z.enum(["conversational", "auto", "scheduled", "approval", "mcp", "ai_task", "email"]).optional(),
        config: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
      }
      assertValidStructuredConfig(input.config);
      await assertAutomationStepAllowed(ctx, input.type, input.config);
      const result = await ctx.container.useCases.updateFlowNode.execute(input.nodeId, {
        name: input.name,
        colour: input.colour,
        type: input.type,
        config: input.config,
      });
      if (result.error) throw toTrpcError(result.error);
      syncDraft(ctx.container, input.flowId);
      return result.data;
    }),

  updatePosition: authenticatedProcedure
    .input(
      z.object({
        nodeId: z.string().guid(),
        flowId: z.string().guid(),
        x: z.number(),
        y: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
      }
      const result = await ctx.container.useCases.updateFlowNodePosition.execute(input.nodeId, input.x, input.y);
      if (result.error) throw toTrpcError(result.error);
      return result.data;
    }),

  delete: authenticatedProcedure
    .input(z.object({ nodeId: z.string().guid(), flowId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
      }
      const result = await ctx.container.useCases.deleteFlowNode.execute(input.nodeId);
      if (result.error) throw toTrpcError(result.error);
      syncDraft(ctx.container, input.flowId);
      return { ok: true };
    }),
});

const edgeRouter = router({
  create: authenticatedProcedure
    .input(
      z.object({
        flowId: z.string().guid(),
        fromNodeId: z.string().guid(),
        toNodeId: z.string().guid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
      }
      const result = await ctx.container.useCases.createFlowEdge.execute(input);
      if (result.error) throw toTrpcError(result.error);
      syncDraft(ctx.container, input.flowId);
      return result.data;
    }),

  // The rule stating when a fork should take this edge. Null clears it, which
  // returns the branch to being described by its destination step's own config.
  setBranchRule: authenticatedProcedure
    .input(
      z.object({
        edgeId: z.string().guid(),
        flowId: z.string().guid(),
        rule: z.string().max(2000).nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
      }
      const result = await ctx.container.useCases.setFlowEdgeBranchRule.execute({
        edgeId: input.edgeId,
        rule: input.rule,
      });
      if (result.error) throw toTrpcError(result.error);
      syncDraft(ctx.container, input.flowId);
      return result.data;
    }),

  delete: authenticatedProcedure
    .input(z.object({ edgeId: z.string().guid(), flowId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
      }
      const result = await ctx.container.useCases.deleteFlowEdge.execute(input.edgeId);
      if (result.error) throw toTrpcError(result.error);
      syncDraft(ctx.container, input.flowId);
      return { ok: true };
    }),
});

export const flowRouter = router({
  list: oversightProcedure.query(async ({ ctx }) => {
    const result = await ctx.container.useCases.listFlows.execute();
    if (result.error) throw toTrpcError(result.error);
    return result.data;
  }),

  listMine: authenticatedProcedure.query(async ({ ctx }) => {
    const result = await ctx.container.useCases.listFlowsForUser.execute(ctx.userId);
    if (result.error) throw toTrpcError(result.error);
    return result.data;
  }),

  create: permissionProcedure("workflow:create_own")
    .input(
      z.object({
        name: z.string().min(1),
        expertRole: z.string().min(1),
        description: z.string().nullable().optional(),
        icon: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.createFlow.execute({
        name: input.name,
        expertRole: input.expertRole,
        description: input.description,
        icon: input.icon,
        ownerUserId: ctx.userId,
      });
      if (result.error) throw toTrpcError(result.error);
      return result.data;
    }),

  getCanvas: authenticatedProcedure
    .input(flowIdInput)
    .query(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.getFlowCanvas.execute(input.flowId);
      if (result.error) throw toTrpcError(result.error);
      if (!result.data) throw new TRPCError({ code: "NOT_FOUND", message: "Flow not found." });

      const { flow } = result.data;
      const canEdit =
        canOversee(ctx) ||
        flow.ownerUserId === ctx.userId ||
        flow.permissions.some((p) => p.userId === ctx.userId && p.role === "owner");

      if (!canEdit) throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to view this flow." });

      return result.data;
    }),

  update: authenticatedProcedure
    .input(
      z.object({
        flowId: z.string().guid(),
        name: z.string().min(1).optional(),
        description: z.string().nullable().optional(),
        icon: z.string().nullable().optional(),
        expertRole: z.string().nullable().optional(),
        status: z.enum(["draft", "published"]).optional(),
        // Optional one-line note recorded on the version when publishing.
        changeSummary: z.string().max(500).nullable().optional(),
        visibility: z
          .discriminatedUnion("kind", [
            z.object({ kind: z.literal("private") }),
            z.object({ kind: z.literal("global") }),
            z.object({ kind: z.literal("group"), groupIds: z.array(z.string().guid()).min(1) }),
            z.object({ kind: z.literal("organisation") }),
          ])
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
      }
      const { flowId, changeSummary, ...patch } = input;
      // A group publish is authorised against the caller's own groups, so resolve
      // them only on that path — every other update skips the extra query.
      const callerGroupIds =
        patch.visibility?.kind === "group"
          ? await resolveCallerGroupIds(ctx.container, ctx.userId, ctx.isAdmin)
          : [];
      // An organisation publish resolves to the owner's own organisation, so it
      // is allowed only when the caller belongs to one — resolved on that path
      // alone.
      const callerHasOrganisation =
        patch.visibility?.kind === "organisation"
          ? await resolveCallerHasOrganisation(ctx.container, ctx.userId)
          : false;
      const result = await ctx.container.useCases.updateFlow.execute(flowId, patch, {
        canPublishToEveryone:
          ctx.isAdmin || ctx.permissions.has("workflow:publish_to_everyone"),
        callerGroupIds,
        callerHasOrganisation,
      });
      if (result.error) throw toTrpcError(result.error);

      // The publish transition promotes the open draft into an immutable
      // version (ADR-015); any other edit refreshes the draft snapshot.
      if (patch.status === "published") {
        const published = await ctx.container.useCases.publishFlowVersion.execute({
          flowId,
          publishedByUserId: ctx.userId,
          changeSummary: changeSummary ?? null,
        });
        if (published.error) throw toTrpcError(published.error);
      } else {
        syncDraft(ctx.container, flowId);
      }

      return result.data;
    }),

  delete: authenticatedProcedure
    .input(flowIdInput)
    .mutation(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to delete this flow." });
      }
      const result = await ctx.container.useCases.deleteFlow.execute(input.flowId);
      if (result.error) throw toTrpcError(result.error);
      return { ok: true };
    }),

  grantOwner: oversightProcedure
    .input(z.object({ flowId: z.string().guid(), userId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const before = await ctx.container.repos.flows.findById(input.flowId);
      const previousPermissions = before.data?.permissions ?? [];
      const result = await ctx.container.useCases.grantFlowOwner.execute(input.flowId, input.userId);
      if (result.error) throw toTrpcError(result.error);
      // Fire-and-forget: the notifier records its outcome in the outbox and a
      // slow or failing SMTP server must never delay or break the grant.
      void ctx.container.useCases.notifyOnFlowShared
        .execute({ flow: result.data, previousPermissions, grantedByUserId: ctx.userId })
        .catch(() => undefined);
      return result.data;
    }),

  // Export and duplicate are gated to the flow's owner or an admin (oversight
  // counts, ADR-066 §4), and the use-cases enforce it again rather than trusting
  // the router (ADR-049 §9). No separate PermissionKey exists — see the ADR for
  // why.
  duplicate: authenticatedProcedure
    .input(flowIdInput)
    .mutation(async ({ ctx, input }) => {
      await requireFeatureForCaller(ctx, "flow_portability");
      const result = await ctx.container.useCases.duplicateFlow.execute({
        flowId: input.flowId,
        requestedByUserId: ctx.userId,
        isAdmin: canOversee(ctx),
      });
      if (result.error) throw toTrpcError(result.error);
      return result.data;
    }),

  // Export, inspect and import are not tRPC procedures: all three carry an
  // archive, and base64 through tRPC would inflate a 50 MB upload by a third for
  // no gain (PRD §7). They live at /api/flows/[id]/export and /api/flows/import,
  // where the size cap is applied before the reader sees anything.

  // Whether each knowledge document of the flow was indexed: its chunk count, 0
  // when indexing failed or has not run (retrieval then never finds it).
  indexStatus: authenticatedProcedure
    .input(flowIdInput)
    .query(async ({ ctx, input }) => {
      if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
      }
      const [flowResult, countsResult] = await Promise.all([
        ctx.container.repos.flows.findById(input.flowId),
        ctx.container.repos.documentChunks.countActiveChunksByFlow(input.flowId),
      ]);
      if (flowResult.error) throw toTrpcError(flowResult.error);
      if (!flowResult.data) throw new TRPCError({ code: "NOT_FOUND", message: "Flow not found." });
      if (countsResult.error) throw toTrpcError(countsResult.error);
      const chunksByPath = new Map(countsResult.data.map((row) => [row.storagePath, row.chunks]));
      return flowResult.data.contextDocs.map((doc) => ({
        id: doc.id,
        filename: doc.filename,
        extractionStatus: doc.extractionStatus,
        chunks: chunksByPath.get(doc.storagePath) ?? 0,
      }));
    }),

  contextDoc: router({
    remove: authenticatedProcedure
      .input(z.object({ flowId: z.string().guid(), docId: z.string() }))
      .mutation(async ({ ctx, input }) => {
        if (!await canEditFlow(ctx.container, input.flowId, ctx.userId, canOversee(ctx))) {
          throw new TRPCError({ code: "FORBIDDEN", message: "You do not have permission to edit this flow." });
        }
        const flowResult = await ctx.container.repos.flows.findById(input.flowId);
        const removedDoc = flowResult.data?.contextDocs.find((doc) => doc.id === input.docId);
        const result = await ctx.container.useCases.removeContextDoc.execute(input.flowId, input.docId);
        if (result.error) throw toTrpcError(result.error);
        // Drop the document's chunks so its content is no longer retrievable.
        if (removedDoc) {
          await ctx.container.repos.documentChunks.deleteByStoragePath(removedDoc.storagePath);
        }
        return { ok: true };
      }),
  }),

  node: nodeRouter,
  edge: edgeRouter,
});
