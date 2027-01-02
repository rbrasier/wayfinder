import { redirect } from "next/navigation";
import { resolveServerViewer } from "@/lib/server-viewer";

export default async function HomePage() {
  const { viewer } = await resolveServerViewer();

  if (!viewer) {
    redirect("/login");
  }

  redirect("/chats");
}
