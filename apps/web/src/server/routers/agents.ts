import { router, technicalAdminProcedure } from "../trpc";
import { toTrpcError } from "../trpc-errors";

export const agentsRouter = router({
  // The A2A agents feeding the auto step's agent picker (executor "a2a"),
  // read from their Agent Cards. Admin-only, as the n8n directory: flow
  // authoring is an admin surface, and the cards are fetched with this install's token.
  list: technicalAdminProcedure.query(async ({ ctx }) => {
    const directory = ctx.container.services.agentDirectory;
    const result = await directory.listAgents();
    if (result.error) throw toTrpcError(result.error);
    return { configured: directory.isConfigured(), agents: result.data };
  }),
});
