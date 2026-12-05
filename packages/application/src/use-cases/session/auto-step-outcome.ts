import type {
  AiTurnPayload,
  AutoNodeConfig,
  FlowNode,
  ISessionEventBus,
  ISessionMessageRepository,
} from "@wayfinder/domain";

export interface AutoStepOutcomeMessages {
  sessionMessages: ISessionMessageRepository;
  sessionEvents?: ISessionEventBus;
}

export interface AutoStepOutcome {
  sessionId: string;
  node: FlowNode;
  status: "completed" | "failed";
  data: Record<string, unknown>;
  message?: string;
  request: Record<string, string> | undefined;
}

// Conversational steps read earlier results only from messages' gathered
// context, never from step outputs: without this an automated step's findings
// would be invisible to the step that writes them up.
const gatheredContext = (outcome: AutoStepOutcome): AiTurnPayload["contextGathered"] => {
  if (outcome.status !== "completed") return [];
  const fields = ((outcome.node.config ?? {}) as unknown as AutoNodeConfig).responseFields ?? [];
  return fields.flatMap((field) => {
    const value = outcome.data[field.key];
    if (value === undefined || value === null || value === "") return [];
    return [{ key: `${outcome.node.name}: ${field.label}`, value: typeof value === "string" ? value : JSON.stringify(value) }];
  });
};

const contentOf = (outcome: AutoStepOutcome): string => {
  if (outcome.status === "completed") {
    return `Completed automated step: ${outcome.node.name}.${outcome.message ? ` ${outcome.message}` : ""}`;
  }
  return `This automated step (${outcome.node.name}) could not finish: ${outcome.message ?? "the step reported a failure"}.`;
};

// One outcome message per applied auto-step result, whichever path delivered it
// (n8n callback, A2A poll, synchronous mock, unattended run). A notify failure
// never fails the result: clients' fallback poll still picks the message up.
export const recordAutoStepOutcome = async (
  messages: AutoStepOutcomeMessages,
  outcome: AutoStepOutcome,
): Promise<void> => {
  const created = await messages.sessionMessages.create({
    sessionId: outcome.sessionId,
    role: "system",
    content: contentOf(outcome),
    stepNodeId: outcome.node.id,
    aiPayload: {
      response: "",
      rationale: "",
      stepCompleteConfidence: 0,
      contextGathered: gatheredContext(outcome),
      ...(outcome.request ? { stepRequest: outcome.request } : {}),
      stepOutcome: outcome.status,
    },
  });
  const events = messages.sessionEvents;
  if (!events) return;
  if (!created.error && typeof created.data.seq === "number") {
    await events.publish(outcome.sessionId, { type: "message.created", seq: created.data.seq }).catch(() => undefined);
  }
  await events.publish(outcome.sessionId, { type: "session.updated" }).catch(() => undefined);
};
