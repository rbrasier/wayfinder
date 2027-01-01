import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { MAX_NO_RESULT_REASON_CHARS } from "@wayfinder/application";
import { isAgentTaskOpen, type AgentTask, type Result, type TemplateField } from "@wayfinder/domain";
import { kickAgentTask } from "@/lib/automation/agent-tasks";
import { accessError, authorizeSessionAccess } from "@/lib/session-access";
import { authenticatedProcedure, canOversee, router, type TrpcContext } from "../trpc";
import { toTrpcError } from "../trpc-errors";

const byTask = z.object({ taskId: z.string().guid() });
const typedText = z.string().min(1).max(20_000);
const fieldValues = z.record(z.string(), z.union([z.string(), z.array(z.record(z.string(), z.string()))]));

const outputLabel = (field: TemplateField): string => {
  const choices = field.options ?? field.itemFields?.map((item) => item.label) ?? [];
  return choices.length > 0 ? `${field.label} (${choices.join(", ")})` : field.label;
};

// Everything an external agent would be sent, for the person deciding whether to.
const requestView = ({ request }: AgentTask) => ({
  instruction: request.instruction,
  inputs: request.inputs.map(({ label, value }) => ({ label, value })),
  outputLabels: request.outputFields.map(outputLabel),
});

const settle = (ctx: TrpcContext, result: Result<AgentTask>) => {
  if (result.error) throw toTrpcError(result.error);
  void ctx.container.services.sessionEvents.publish(result.data.sessionId, { type: "session.updated" });
  // A retry returns the new attempt, which is the one with something to send.
  kickAgentTask(ctx.container, result.data.id);
  return { ok: true as const };
};

// What a person does for an agent working on a chat's step (ADR-071 §6). Each action
// is authorised by its use case: only the person the task waits for may take it.
export const agentTaskRouter = router({
  // The open task on the step the chat is at, for anyone who may read the chat.
  current: authenticatedProcedure
    .input(z.object({ sessionId: z.string().guid() }))
    .query(async ({ ctx, input }) => {
      const { container, userId } = ctx;
      const access = await authorizeSessionAccess(container, input.sessionId, userId, canOversee(ctx), {
        requireSend: false,
        allowApprover: true,
      });
      if (!access.authorized) {
        const code = access.status === 404 ? "NOT_FOUND" : access.status === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR";
        throw new TRPCError({ code, message: accessError(access.status) });
      }
      const session = await container.repos.sessions.findById(input.sessionId);
      if (session.error) throw toTrpcError(session.error);
      if (!session.data?.currentNodeId || session.data.status !== "active") return null;
      const latest = await container.repos.agentTasks.findLatest(session.data.id, session.data.currentNodeId);
      if (latest.error) throw toTrpcError(latest.error);
      const task = latest.data;
      if (!task || !isAgentTaskOpen(task.state)) return null;

      const neededUserId = task.awaitingUserId ?? session.data.userId;
      const isViewer = neededUserId === userId;
      const needed = await container.repos.users.findById(neededUserId);
      return {
        id: task.id,
        nodeId: task.nodeId,
        state: task.state,
        agentName: task.agentName,
        classification: task.agentClassification,
        failureReason: task.failureReason,
        neededName: needed.error ? null : (needed.data?.name ?? null),
        isViewer,
        wasSent: task.outboundMessageId !== null,
        request: isViewer && task.state === "needs_approval" ? requestView(task) : null,
        exchange: task.exchange.filter((entry) => entry.from !== "wayfinder").map(({ at, from, text }) => ({ at, from, text })),
        fields: isViewer ? task.request.outputFields : [],
        draftResult: isViewer ? task.draftResult : null,
      };
    }),

  approve: authenticatedProcedure
    .input(byTask)
    .mutation(async ({ ctx, input }) =>
      settle(ctx, await ctx.container.useCases.approveAgentRequest.execute({ ...input, userId: ctx.userId })),
    ),

  decline: authenticatedProcedure
    .input(byTask)
    .mutation(async ({ ctx, input }) =>
      settle(ctx, await ctx.container.useCases.declineAgentRequest.execute({ ...input, userId: ctx.userId })),
    ),

  continueWithoutResult: authenticatedProcedure
    .input(byTask.extend({ reason: z.string().min(1).max(MAX_NO_RESULT_REASON_CHARS) }))
    .mutation(async ({ ctx, input }) =>
      settle(ctx, await ctx.container.useCases.continueWithoutAgentResult.execute({ ...input, userId: ctx.userId })),
    ),

  reply: authenticatedProcedure
    .input(byTask.extend({ text: typedText }))
    .mutation(async ({ ctx, input }) =>
      settle(ctx, await ctx.container.useCases.replyToAgent.execute({ ...input, userId: ctx.userId })),
    ),

  draftResult: authenticatedProcedure
    .input(byTask.extend({ text: typedText }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.draftAgentResult.execute({ ...input, userId: ctx.userId });
      if (result.error) throw toTrpcError(result.error);
      return result.data;
    }),

  confirmResult: authenticatedProcedure
    .input(byTask.extend({ values: fieldValues }))
    .mutation(async ({ ctx, input }) =>
      settle(ctx, await ctx.container.useCases.confirmAgentResult.execute({ ...input, userId: ctx.userId })),
    ),

  retry: authenticatedProcedure
    .input(byTask)
    .mutation(async ({ ctx, input }) =>
      settle(ctx, await ctx.container.useCases.retryAgentTask.execute({ ...input, userId: ctx.userId })),
    ),

  stop: authenticatedProcedure
    .input(byTask)
    .mutation(async ({ ctx, input }) =>
      settle(ctx, await ctx.container.useCases.stopAgentTask.execute({ ...input, userId: ctx.userId })),
    ),
});
