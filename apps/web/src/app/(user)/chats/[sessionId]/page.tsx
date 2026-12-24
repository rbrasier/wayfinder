import { createServerHelpers } from "@/trpc/server";
import { ChatSessionContent } from "./_content";

interface ChatSessionPageProps {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ invite?: string | string[] }>;
}

export default async function ChatSessionPage({ params, searchParams }: ChatSessionPageProps) {
  const [{ sessionId }, { invite: rawInvite }] = await Promise.all([params, searchParams]);
  const invite = typeof rawInvite === "string" ? rawInvite : undefined;
  const { trpc, HydrateClient } = await createServerHelpers();
  void trpc.session.get.prefetch({ sessionId, invite });
  return (
    <HydrateClient>
      <ChatSessionContent sessionId={sessionId} invite={invite} />
    </HydrateClient>
  );
}
