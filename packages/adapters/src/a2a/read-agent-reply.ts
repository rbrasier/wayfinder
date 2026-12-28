import { TaskState, type Message, type Part, type SendMessageResult, type Task } from "@a2a-js/sdk";
import type { AgentAnswerPart, RemoteAgentSnapshot } from "@wayfinder/domain";

// Reads an A2A reply into Wayfinder's own terms (ADR-071 §3). The compatibility
// layer and hand-written servers both leave optional lists out, so none is
// assumed to be there.

const STATUS_BY_STATE: Partial<Record<TaskState, RemoteAgentSnapshot["status"]>> = {
  [TaskState.TASK_STATE_SUBMITTED]: "working",
  [TaskState.TASK_STATE_WORKING]: "working",
  [TaskState.TASK_STATE_INPUT_REQUIRED]: "needs_reply",
  [TaskState.TASK_STATE_COMPLETED]: "completed",
};

const FAILURE_BY_STATE: Partial<Record<TaskState, string>> = {
  [TaskState.TASK_STATE_REJECTED]: "The agent declined the task.",
  [TaskState.TASK_STATE_CANCELED]: "The agent cancelled the task.",
  [TaskState.TASK_STATE_AUTH_REQUIRED]: "The agent asked for a sign-in Wayfinder does not have.",
};

const answerParts = (parts: Part[] | undefined, source: AgentAnswerPart["source"]): AgentAnswerPart[] =>
  (parts ?? []).flatMap((part): AgentAnswerPart[] => {
    if (part.content?.$case === "text") return [{ kind: "text", text: part.content.value, source }];
    if (part.content?.$case === "data") return [{ kind: "data", data: part.content.value, source }];
    // Files are not exchanged with agents.
    return [];
  });

const textOf = (message: Message | undefined): string =>
  (message?.parts ?? [])
    .flatMap((part) => (part.content?.$case === "text" ? [part.content.value] : []))
    .join("\n\n");

export const readTask = (task: Task): RemoteAgentSnapshot => {
  const state = task.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED;
  const status = STATUS_BY_STATE[state] ?? "failed";
  const said = textOf(task.status?.message);
  const answer = [
    ...(task.artifacts ?? []).flatMap((artifact) => answerParts(artifact.parts, "artifact")),
    ...answerParts(task.status?.message?.parts, "message"),
  ];
  return {
    status,
    taskId: task.id || null,
    contextId: task.contextId || null,
    statusText: status === "failed" ? said || (FAILURE_BY_STATE[state] ?? "The agent could not finish the task.") : said,
    answer: status === "completed" ? answer : [],
  };
};

// A direct message, with no task behind it, is a finished answer.
export const readSendResult = (result: SendMessageResult): RemoteAgentSnapshot => {
  if (!("messageId" in result)) return readTask(result);
  return {
    status: "completed",
    taskId: result.taskId || null,
    contextId: result.contextId || null,
    statusText: textOf(result),
    answer: answerParts(result.parts, "message"),
  };
};
