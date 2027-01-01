import type { AgentFieldValues } from "./agent-answer";
import type { AgentClassification } from "./remote-agent";
import type { TemplateField } from "./template-field";

// What an agent's task can need from a person: leave to send a request to an
// external agent, an answer to the agent's question, or the result itself.
export type AgentTaskNeed = "approval" | "reply" | "result";

// One attempt at an AI task by a registered agent (ADR-071 §3).
//
// queued → sending → working → succeeded
//    ↕                 ↕
// needs_approval   needs_reply
// any open state → needs_result → succeeded | retried | stopped
export type AgentTaskState =
  | "queued"
  | "sending"
  | "working"
  | `needs_${AgentTaskNeed}`
  | "succeeded"
  | "retried"
  | "stopped";

const WAITING_STATES: readonly AgentTaskState[] = ["needs_approval", "needs_reply", "needs_result"];
const OPEN_STATES: readonly AgentTaskState[] = ["queued", "sending", "working", ...WAITING_STATES];

export const isAgentTaskOpen = (state: AgentTaskState): boolean => OPEN_STATES.includes(state);

export const isAgentTaskWaitingOnPerson = (state: AgentTaskState): boolean => WAITING_STATES.includes(state);

export interface AgentTaskRequest {
  instruction: string;
  inputs: Array<{ key: string; label: string; value: string }>;
  outputFields: TemplateField[];
}

// What passed between Wayfinder, the agent and the people helping it, oldest
// first. `userId` is set only for a person.
export interface AgentExchangeEntry {
  at: string;
  from: "wayfinder" | "agent" | "person";
  userId: string | null;
  text: string;
}

export interface AgentTask {
  id: string;
  sessionId: string;
  flowId: string;
  nodeId: string;
  // Null once the agent has been deleted; the name and class are kept.
  agentId: string | null;
  agentName: string;
  agentClassification: AgentClassification;
  attempt: number;
  // The key of this attempt's entry in `Session.pendingExecutions`.
  correlationId: string;
  state: AgentTaskState;
  request: AgentTaskRequest;
  outboundMessageId: string | null;
  remoteTaskId: string | null;
  remoteContextId: string | null;
  exchange: AgentExchangeEntry[];
  // The fields read from what a person typed, until they confirm them.
  draftResult: AgentFieldValues | null;
  failureReason: string | null;
  // The user the step was started for.
  actorId: string | null;
  // Who agreed to an external agent being sent the request, and when.
  approvedByUserId: string | null;
  approvedAt: Date | null;
  awaitingUserId: string | null;
  deadlineAt: Date;
  waitingSince: Date | null;
  lastPolledAt: Date | null;
  claimedAt: Date | null;
  finishedAt: Date | null;
  // Set once the run has moved past the step this attempt completed.
  consumedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewAgentTask = Pick<
  AgentTask,
  | "sessionId"
  | "flowId"
  | "nodeId"
  | "agentId"
  | "agentName"
  | "agentClassification"
  | "attempt"
  | "correlationId"
  | "request"
  | "actorId"
  | "deadlineAt"
> &
  // Only for a retry, which sends again what was already approved.
  Partial<Pick<AgentTask, "approvedByUserId" | "approvedAt">>;

export type AgentTaskPatch = Partial<
  Pick<
    AgentTask,
    | "state"
    | "outboundMessageId"
    | "remoteTaskId"
    | "remoteContextId"
    | "exchange"
    | "draftResult"
    | "failureReason"
    | "approvedByUserId"
    | "approvedAt"
    | "awaitingUserId"
    | "deadlineAt"
    | "waitingSince"
    | "lastPolledAt"
    | "claimedAt"
    | "finishedAt"
    | "consumedAt"
  >
>;

// Time spent waiting on a person does not count towards the agent's limit.
export const deadlineAfterWait = (
  task: Pick<AgentTask, "deadlineAt" | "waitingSince">,
  now: Date,
): Date => {
  if (!task.waitingSince) return task.deadlineAt;
  return new Date(task.deadlineAt.getTime() + now.getTime() - task.waitingSince.getTime());
};

const describeField = (field: TemplateField): Record<string, unknown> => ({
  key: field.key,
  label: field.label,
  type: field.type,
  required: !field.optional,
  ...(field.options ? { options: field.options } : {}),
  ...(field.itemFields ? { itemFields: field.itemFields.map(describeField) } : {}),
});

const fieldLine = (field: TemplateField): string => {
  const rules = [
    field.type,
    field.optional ? "optional" : "required",
    ...(field.options ? [`one of: ${field.options.join(", ")}`] : []),
    ...(field.itemFields ? [`a list of objects with: ${field.itemFields.map((item) => item.key).join(", ")}`] : []),
  ];
  return `- ${field.key} (${field.label}): ${rules.join("; ")}`;
};

// The message holds the instruction, the inputs the author picked and the
// expected fields — nothing else the run knows.
export const agentRequestText = (request: AgentTaskRequest): string =>
  [
    request.instruction,
    ...(request.inputs.length > 0
      ? ["", "Inputs:", ...request.inputs.map((input) => `- ${input.label}: ${input.value}`)]
      : []),
    "",
    "Return a JSON object with these keys:",
    ...request.outputFields.map(fieldLine),
  ].join("\n");

export const agentRequestData = (request: AgentTaskRequest): Record<string, unknown> => ({
  instruction: request.instruction,
  inputs: Object.fromEntries(request.inputs.map((input) => [input.key, input.value])),
  outputFields: request.outputFields.map(describeField),
});
