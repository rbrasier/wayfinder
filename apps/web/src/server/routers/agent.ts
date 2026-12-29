import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { MAX_AGENT_REQUEST_TIMEOUT_MS, MIN_AGENT_REQUEST_TIMEOUT_MS } from "@wayfinder/domain";
import { isAdminSurfaceEnabled } from "../admin-surface-flags";
import { isFeatureEnabledForCaller } from "../feature-gates";
import { authenticatedProcedure, router, technicalAdminProcedure } from "../trpc";
import { toTrpcError } from "../trpc-errors";
import { signInInputs } from "./sign-in-inputs";

const details = {
  description: z.string().max(2000).nullable().optional(),
  classification: z.enum(["internal", "external"]).optional(),
  requestTimeoutMs: z.number().int().min(MIN_AGENT_REQUEST_TIMEOUT_MS).max(MAX_AGENT_REQUEST_TIMEOUT_MS).optional(),
  ...signInInputs,
};
const labelSchema = z.string().min(1).max(200);
const cardUrlSchema = z.string().min(1).max(2048);
const byId = z.object({ id: z.string().guid() });

// Closed while a2a_agents is off, Test included, because it contacts the agent.
const agentAdminProcedure = technicalAdminProcedure.use(async ({ ctx, next }) => {
  if (!(await isAdminSurfaceEnabled(ctx.container, "a2a_agents"))) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Using agents is switched off." });
  }
  return next();
});

// The register of agents an AI task may be given to (ADR-071 §2).
export const agentRouter = router({
  list: agentAdminProcedure.query(async ({ ctx }) => {
    const result = await ctx.container.useCases.listRemoteAgents.execute({ includeDisabled: true });
    if (result.error) throw toTrpcError(result.error);
    return result.data;
  }),

  // Authors see which agents exist and whether they are external, not where they
  // are or how Wayfinder signs in. Empty rather than refused when the flag is off for
  // them, because the AI task editor asks whether or not agents are in use.
  listForAuthors: authenticatedProcedure.query(async ({ ctx }) => {
    if (!(await isFeatureEnabledForCaller(ctx, "a2a_agents"))) return [];
    const result = await ctx.container.useCases.listRemoteAgents.execute();
    if (result.error) throw toTrpcError(result.error);
    return result.data.map(({ id, label, description, classification }) => ({ id, label, description, classification }));
  }),

  register: agentAdminProcedure
    .input(z.object({ label: labelSchema, cardUrl: cardUrlSchema, ...details }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.registerRemoteAgent.execute({ ...input, createdByUserId: ctx.userId });
      if (result.error) throw toTrpcError(result.error);
      return result.data;
    }),

  update: agentAdminProcedure
    .input(byId.extend({ label: labelSchema.optional(), cardUrl: cardUrlSchema.optional(), ...details }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.updateRemoteAgent.execute(input);
      if (result.error) throw toTrpcError(result.error);
      return result.data;
    }),

  setStatus: agentAdminProcedure
    .input(byId.extend({ status: z.enum(["active", "disabled"]) }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.setRemoteAgentStatus.execute(input);
      if (result.error) throw toTrpcError(result.error);
      return result.data;
    }),

  delete: agentAdminProcedure.input(byId).mutation(async ({ ctx, input }) => {
    const result = await ctx.container.useCases.deleteRemoteAgent.execute(input.id);
    if (result.error) throw toTrpcError(result.error);
    return { ok: true as const };
  }),

  // Reads the Agent Card, so an admin can confirm the address and sign-in without
  // giving the agent any work.
  test: agentAdminProcedure.input(byId).mutation(async ({ ctx, input }) => {
    const result = await ctx.container.useCases.testRemoteAgent.execute(input.id);
    if (result.error) throw toTrpcError(result.error);
    return result.data;
  }),
});
