import { z } from "zod";
import {
  createUserInputSchema,
  deleteUserInputSchema,
  listUsersInputSchema,
  resetUserPasswordInputSchema,
  updateProfileInputSchema,
  updateUserInputSchema,
} from "@wayfinder/shared";
import {
  adminCallerOf,
  adminProcedure,
  anyPermissionProcedure,
  authenticatedProcedure,
  publicProcedure,
  router,
  userAdminProcedure,
} from "../trpc";
import { toTrpcError } from "../trpc-errors";

export const userRouter = router({
  // What the UI needs to decide which page a visitor may open, and null for one who
  // is not signed in. Public because an expired session is an ordinary visit, not an
  // error to record. Asked once by almost every page, so it reads nothing extra.
  viewer: publicProcedure.query(({ ctx }) => {
    if (!ctx.userId) return null;
    return {
      isAdmin: ctx.isAdmin,
      isSimulated: ctx.impersonatorId !== null,
      permissions: [...ctx.permissions],
    };
  }),

  me: authenticatedProcedure.query(async ({ ctx }) => {
    const result = await ctx.container.repos.users.findById(ctx.userId);
    const user = result.error ? null : result.data;
    return {
      userId: ctx.userId,
      isAdmin: ctx.isAdmin,
      name: user?.name ?? null,
      role: user?.role ?? null,
      team: user?.team ?? null,
      email: user?.email ?? null,
      permissions: [...ctx.permissions],
      // Drives the first-login welcome tour gate (ADR-056): pending until the
      // user completes or skips it, or an admin restarts it from Settings.
      welcomeTourPending: user ? user.welcomeTourCompletedAt === null : false,
    };
  }),

  completeWelcomeTour: authenticatedProcedure.mutation(async ({ ctx }) => {
    const result = await ctx.container.useCases.setWelcomeTourCompleted.execute(ctx.userId, true);
    if (result.error) throw toTrpcError(result.error);
    return { ok: true };
  }),

  restartWelcomeTour: authenticatedProcedure.mutation(async ({ ctx }) => {
    const result = await ctx.container.useCases.setWelcomeTourCompleted.execute(ctx.userId, false);
    if (result.error) throw toTrpcError(result.error);
    return { ok: true };
  }),

  // The caller's own remembered drawn signature (ADR-067 §2). There is no way to
  // read or write anyone else's.
  getDrawnSignature: authenticatedProcedure.query(async ({ ctx }) => {
    const result = await ctx.container.useCases.getDrawnSignature.execute(ctx.userId);
    if (result.error) throw toTrpcError(result.error);
    return result.data;
  }),

  saveDrawnSignature: authenticatedProcedure
    .input(z.object({ pngBase64: z.string().min(1).max(400_000) }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.saveDrawnSignature.execute({
        userId: ctx.userId,
        impersonatorId: ctx.impersonatorId,
        png: Buffer.from(input.pngBase64, "base64"),
      });
      if (result.error) throw toTrpcError(result.error);
      return { updatedAt: result.data.updatedAt };
    }),

  updateProfile: authenticatedProcedure
    .input(updateProfileInputSchema)
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.updateUser.execute(ctx.userId, input, adminCallerOf(ctx));
      if (result.error) throw toTrpcError(result.error);
      return {
        name: result.data.name,
        role: result.data.role,
        team: result.data.team,
        email: result.data.email,
      };
    }),

  list: anyPermissionProcedure(["admin:users", "admin:oversight"]).input(listUsersInputSchema).query(async ({ ctx, input }) => {
    const result = await ctx.container.useCases.listUsers.execute(input);
    if (result.error) throw toTrpcError(result.error);
    return result.data;
  }),

  create: userAdminProcedure.input(createUserInputSchema).mutation(async ({ ctx, input }) => {
    const result = await ctx.container.useCases.createUser.execute(input, adminCallerOf(ctx));
    if (result.error) throw toTrpcError(result.error);
    return result.data;
  }),

  update: userAdminProcedure.input(updateUserInputSchema).mutation(async ({ ctx, input }) => {
    const { id, ...patch } = input;
    const result = await ctx.container.useCases.updateUser.execute(id, patch, adminCallerOf(ctx));
    if (result.error) throw toTrpcError(result.error);
    return result.data;
  }),

  resetPassword: userAdminProcedure
    .input(resetUserPasswordInputSchema)
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.useCases.resetUserPassword.execute({
        actorId: ctx.userId,
        userId: input.id,
        password: input.password,
        caller: adminCallerOf(ctx),
      });
      if (result.error) throw toTrpcError(result.error);
      return { sessionsRevoked: result.data.sessionsRevoked };
    }),

  delete: userAdminProcedure.input(deleteUserInputSchema).mutation(async ({ ctx, input }) => {
    const result = await ctx.container.useCases.deleteUser.execute(input.id, adminCallerOf(ctx));
    if (result.error) throw toTrpcError(result.error);
    return { ok: true };
  }),

  // The leaver flow: end every session the user holds now, rather than waiting
  // out their natural expiry (ADR-035 §1). Lives here because there is no admin
  // router; adminProcedure is the authorisation boundary.
  revokeSessions: adminProcedure
    .input(z.object({ userId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.container.revokeUserSessions(input.userId);
      if (result.error) throw toTrpcError(result.error);
      return { revokedCount: result.data };
    }),
});
