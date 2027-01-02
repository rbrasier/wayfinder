import { redirect } from "next/navigation";
import { resolveServerViewer } from "@/lib/server-viewer";
import { RegisterForm } from "./register-form";

export default async function RegisterPage() {
  const { viewer } = await resolveServerViewer();
  if (viewer) {
    redirect("/chats");
  }

  return <RegisterForm />;
}
