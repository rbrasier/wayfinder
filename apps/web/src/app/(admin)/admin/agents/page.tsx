import { createServerHelpers } from "@/trpc/server";
import { AdminAgentsContent } from "./_content";
import { requireAdminPath } from "@/lib/admin-page-guard";

export default async function AdminAgentsPage() {
  await requireAdminPath("/admin/agents");
  const { trpc, HydrateClient } = await createServerHelpers();
  void trpc.agent.list.prefetch();
  return (
    <HydrateClient>
      <AdminAgentsContent />
    </HydrateClient>
  );
}
