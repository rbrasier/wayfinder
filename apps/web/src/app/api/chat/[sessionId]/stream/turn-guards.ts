// The chat page hides the composer at an approval gate, but that is only the
// client. Without this check a turn posted to the route while the session waits
// at an approval runs as if the step were a conversation, and a confident reply
// advances the session past the approval without anyone deciding it. Only a decision may move a session off an approval step.
export const turnRefusalForNode = (node: { type: string }): Response | null => {
  if (node.type !== "approval") return null;
  return new Response("This step is waiting for an approval decision, not a message.", { status: 409 });
};
