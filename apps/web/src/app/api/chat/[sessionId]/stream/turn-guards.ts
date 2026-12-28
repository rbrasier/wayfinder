// The chat page hides or redirects the composer on these steps, but that is only the
// client. A turn posted to the route anyway would run as if the step were a
// conversation, and a confident reply would advance the session past it: past an
// approval nobody decided, or past a task whose agent is still working (ADR-071 §6).
const REFUSALS: Record<string, string> = {
  approval: "This step is waiting for an approval decision, not a message.",
  ai_task: "This step runs by itself and does not take messages.",
  email: "This step runs by itself and does not take messages.",
};

export const turnRefusalForNode = (node: { type: string }): Response | null => {
  const reason = REFUSALS[node.type];
  return reason ? new Response(reason, { status: 409 }) : null;
};
