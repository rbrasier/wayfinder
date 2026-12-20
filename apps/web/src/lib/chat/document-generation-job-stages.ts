import type { ConversationalNodeConfig, FlowNode, SessionMessage } from "@wayfinder/domain";

// The completed step's milestone: its latest assistant message, which carries
// the document (or a structured step's record).
export const findMilestoneMessage = (messages: readonly SessionMessage[], completedNodeId: string): SessionMessage | null =>
  [...messages].reverse().find((message) => message.role === "assistant" && message.stepNodeId === completedNodeId) ??
  null;

// A retry skips generation the lost run already finished. The first attempt
// always generates: a step revisited after changes requested reuses no document.
export const isDocumentStageDone = (
  messages: readonly SessionMessage[],
  messageId: string,
  attempts: number,
): boolean => {
  if (attempts <= 1) return false;
  return messages.find((message) => message.id === messageId)?.documentStatus === "complete";
};

// Only messages after the milestone count: a flow that loops back already has
// messages for the step it returns to.
export const isNextStepOpened = (
  messages: readonly SessionMessage[],
  messageId: string,
  newNodeId: string | null,
): boolean => {
  if (!newNodeId) return true;
  const milestoneIndex = messages.findIndex((message) => message.id === messageId);
  return messages.slice(milestoneIndex + 1).some((message) => message.stepNodeId === newNodeId);
};

// Lambda freezes the process once a response is sent, so work started after
// Proceed answers would stall mid-run and hold its claim for the whole lease.
// There the job is left pending for the next scheduler tick, which awaits it.
export const startsJobsAfterResponse = (env: { AWS_LAMBDA_FUNCTION_NAME?: string }): boolean =>
  !env.AWS_LAMBDA_FUNCTION_NAME;

// Mirrors the condition generateCompletedStepOutput generates a document under.
export const generatesDocument = (node: FlowNode): boolean => {
  const config = node.config as unknown as ConversationalNodeConfig;
  return config.outputType === "generate_document" && Boolean(config.documentTemplatePath);
};
