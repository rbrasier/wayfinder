import "./pdf-support.js";
import { POST } from "../../../apps/api/src/http/routes/internal/scheduler/tick/route.js";
import { loadSecrets } from "./secrets.js";

// Runs the endpoint's own code in this function rather than calling it over HTTP.
// Only a Wayfinder UI can call the backend's addresses, and EventBridge is not one
// (ADR-071 §4).
export const handler = async (): Promise<{ ticked: true }> => {
  await loadSecrets();
  const response = await POST(
    new Request("http://scheduler/api/internal/scheduler/tick", {
      method: "POST",
      headers: { "x-scheduler-secret": process.env.SCHEDULER_TICK_SECRET ?? "" },
    }),
  );
  // Thrown, so the invocation counts as failed and an alarm can see it.
  if (!response.ok) throw new Error(`Scheduler tick failed: ${response.status} ${await response.text()}`);
  return { ticked: true };
};
