import type { A2aTaskOutcome } from "@wayfinder/domain";

// The parts of the A2A protocol an agent step uses, for both wire versions in
// use: 1.0 (SendMessage / GetTask / CancelTask, member-named parts,
// TASK_STATE_* states) and 0.3 (message/send / tasks/get / tasks/cancel,
// `kind`-tagged parts, lowercase states). Only the JSON-RPC binding is spoken.

export type A2aVersion = "1.0" | "0.3";

export interface A2aInterface {
  endpoint: string;
  protocolVersion: A2aVersion;
}

export interface ParsedAgentCard {
  name: string;
  description: string;
  skills: { id: string; name: string; description: string | null }[];
  // Null when the card offers no JSON-RPC interface this client speaks.
  jsonRpc: A2aInterface | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const versionOf = (value: unknown): A2aVersion | null => {
  const raw = text(value);
  if (raw.startsWith("1.")) return "1.0";
  if (raw.startsWith("0.3")) return "0.3";
  return null;
};

const isJsonRpc = (binding: unknown) => text(binding).toUpperCase() === "JSONRPC";

// 1.0 cards list supportedInterfaces in preference order; 0.3 cards give a main
// url with preferredTransport and protocolVersion, plus additionalInterfaces.
const jsonRpcInterfaceOf = (card: Record<string, unknown>): A2aInterface | null => {
  const supported = Array.isArray(card.supportedInterfaces) ? card.supportedInterfaces.filter(isRecord) : [];
  for (const entry of supported) {
    const version = versionOf(entry.protocolVersion) ?? (supported.length ? "1.0" : null);
    if (isJsonRpc(entry.protocolBinding) && text(entry.url) && version) return { endpoint: text(entry.url), protocolVersion: version };
  }
  const legacyVersion = versionOf(card.protocolVersion) ?? "0.3";
  if (legacyVersion === "0.3") {
    if (text(card.url) && (!card.preferredTransport || isJsonRpc(card.preferredTransport))) {
      return { endpoint: text(card.url), protocolVersion: "0.3" };
    }
    const additional = Array.isArray(card.additionalInterfaces) ? card.additionalInterfaces.filter(isRecord) : [];
    const jsonRpc = additional.find((entry) => isJsonRpc(entry.transport) && text(entry.url));
    if (jsonRpc) return { endpoint: text(jsonRpc.url), protocolVersion: "0.3" };
  }
  return null;
};

export const parseAgentCard = (body: unknown): ParsedAgentCard | null => {
  if (!isRecord(body) || !text(body.name)) return null;
  const skills = Array.isArray(body.skills) ? body.skills.filter(isRecord) : [];
  return {
    name: text(body.name),
    description: text(body.description),
    skills: skills
      .filter((skill) => text(skill.id))
      .map((skill) => ({ id: text(skill.id), name: text(skill.name) || text(skill.id), description: text(skill.description) || null })),
    jsonRpc: jsonRpcInterfaceOf(body),
  };
};

export const methodNames = (version: A2aVersion) =>
  version === "1.0"
    ? { send: "SendMessage", get: "GetTask", cancel: "CancelTask" }
    : { send: "message/send", get: "tasks/get", cancel: "tasks/cancel" };

// The step's request as one user message: the instruction as text, the inputs
// and the fields the step expects back as data. The agent is asked not to hold
// the connection open; the task is polled instead.
export const sendMessageParams = (
  version: A2aVersion,
  messageId: string,
  instruction: string,
  data: Record<string, unknown>,
): Record<string, unknown> =>
  version === "1.0"
    ? {
        message: {
          messageId,
          role: "ROLE_USER",
          parts: [{ text: instruction }, { data, mediaType: "application/json" }],
        },
        configuration: { returnImmediately: true },
      }
    : {
        message: {
          kind: "message",
          messageId,
          role: "user",
          parts: [{ kind: "text", text: instruction }, { kind: "data", data }],
        },
        configuration: { blocking: false },
      };

// "TASK_STATE_INPUT_REQUIRED" and "input-required" both become "input-required".
const normaliseState = (state: unknown): string =>
  text(state).toLowerCase().replace(/^task_state_/, "").replace(/_/g, "-");

const RUNNING_STATES = new Set(["submitted", "working", "unspecified", ""]);
// The agent wants more from the caller, which an automated step cannot give.
const STUCK_STATES: Record<string, string> = {
  "input-required": "the agent asked for more input, which an automated step cannot give",
  "auth-required": "the agent asked for further authorisation",
};

type Parts = Record<string, unknown>[];

const partsOf = (holder: unknown): Parts =>
  isRecord(holder) && Array.isArray(holder.parts) ? holder.parts.filter(isRecord) : [];

// Data parts are merged into the step's fields; text parts become its message.
const contentOf = (parts: Parts): { data: Record<string, unknown>; texts: string[] } => {
  const data: Record<string, unknown> = {};
  const texts: string[] = [];
  for (const part of parts) {
    if (isRecord(part.data)) Object.assign(data, part.data);
    else if (typeof part.text === "string" && part.text.trim()) texts.push(part.text.trim());
  }
  return { data, texts };
};

export type SendOutcome =
  | { kind: "task"; taskId: string; outcome: A2aTaskOutcome }
  | { kind: "message"; outcome: A2aTaskOutcome };

// A Task as either version returns it, reduced to the step's outcome.
export const taskOutcomeOf = (task: Record<string, unknown>): A2aTaskOutcome => {
  const status = isRecord(task.status) ? task.status : {};
  const state = normaliseState(status.state);
  if (RUNNING_STATES.has(state)) return { status: "running" };

  const artifacts = Array.isArray(task.artifacts) ? task.artifacts.filter(isRecord) : [];
  const fromArtifacts = contentOf(artifacts.flatMap(partsOf));
  const fromStatus = contentOf(partsOf(status.message));
  const message = [...fromArtifacts.texts, ...fromStatus.texts].join("\n\n") || undefined;

  if (state === "completed") {
    return { status: "completed", data: { ...fromStatus.data, ...fromArtifacts.data }, ...(message ? { message } : {}) };
  }
  const reason = STUCK_STATES[state] ?? fromStatus.texts.join(" ") ?? "";
  return { status: "failed", data: {}, message: reason || `the agent's task ended as ${state}` };
};

// SendMessage answers with a Task or a Message: 1.0 wraps it ({task} or
// {message}), 0.3 tags it with `kind`.
export const sendOutcomeOf = (result: unknown): SendOutcome | null => {
  if (!isRecord(result)) return null;
  const task = isRecord(result.task) ? result.task : result.kind === "task" ? result : null;
  if (task && text(task.id)) return { kind: "task", taskId: text(task.id), outcome: taskOutcomeOf(task) };
  const message = isRecord(result.message) ? result.message : result.kind === "message" ? result : null;
  if (message) {
    const content = contentOf(partsOf(message));
    const words = content.texts.join("\n\n");
    return { kind: "message", outcome: { status: "completed", data: content.data, ...(words ? { message: words } : {}) } };
  }
  return null;
};

export const taskOf = (result: unknown): Record<string, unknown> | null =>
  isRecord(result) ? (isRecord(result.task) ? result.task : result) : null;
