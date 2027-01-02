export const COMPLETE_CONFIDENCE_THRESHOLD = 90;

interface ScoredMessage {
  role: string;
  confidence: number | null;
  aiPayload?: { stepCompleteConfidence: number | null } | null;
}

// How complete a message says its step is. An agent's result carries no score
// because nothing scored it, but it is only stored once accepted, so its step is
// done (ADR-071 §8). Null when the message says nothing about its step.
export const completionScore = (message: ScoredMessage): number | null => {
  if (message.role !== "assistant") return null;
  if (message.confidence !== null) return message.confidence;
  return message.aiPayload?.stepCompleteConfidence === null ? 100 : null;
};

// The steps the progress rail ticks: scored complete, not where the chat is now,
// and still on the path it is taking.
export const completedStepIds = (
  messages: readonly (ScoredMessage & { stepNodeId: string | null })[],
  currentNodeId: string | null,
  abandonedNodeIds: readonly string[],
): string[] => {
  const completed = new Set<string>();
  for (const message of messages) {
    const { stepNodeId } = message;
    if (!stepNodeId || stepNodeId === currentNodeId || abandonedNodeIds.includes(stepNodeId)) continue;
    if ((completionScore(message) ?? 0) >= COMPLETE_CONFIDENCE_THRESHOLD) completed.add(stepNodeId);
  }
  return [...completed];
};
