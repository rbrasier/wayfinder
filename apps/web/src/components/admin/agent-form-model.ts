import {
  oauthFieldsOf,
  parseCustomHeaders,
  secondsToTimeoutMs,
  signInChange,
  signInMethodOf,
  signInProblems,
  timeoutMsToSeconds,
  type OAuthSettingsView,
  type SignInChange,
  type SignInFieldValues,
  type SignInMethod,
} from "./mcp-server-form-model";

// The Agents screen's copy and form, apart from the markup (ADR-071 §2). Secrets
// are write-only: a saved one is never read back, only kept or replaced.

export type AgentClassificationValue = "internal" | "external";

export const AGENT_CLASSIFICATION_OPTIONS: readonly {
  value: AgentClassificationValue;
  label: string;
  description: string;
}[] = [
  {
    value: "external",
    label: "External",
    description:
      "Run by another organisation, or you are not sure. Usable in flows; marked External to authors, on results and on every audit entry.",
  },
  {
    value: "internal",
    label: "Internal",
    description: "Run by your own organisation. Usable in flows; marked Internal on results and on every audit entry.",
  },
];

export interface AgentForm {
  label: string;
  cardUrl: string;
  description: string;
  classification: AgentClassificationValue;
  timeoutSeconds: string;
  signInMethod: SignInMethod;
  signIn: SignInFieldValues;
  customHeaders: string;
}

export interface SavedAgent {
  label: string;
  cardUrl: string;
  description: string | null;
  classification: AgentClassificationValue;
  requestTimeoutMs: number;
  hasCredential: boolean;
  oauth: OAuthSettingsView | null;
}

export const agentFormFrom = (agent: SavedAgent | null): AgentForm => ({
  label: agent?.label ?? "",
  cardUrl: agent?.cardUrl ?? "",
  description: agent?.description ?? "",
  classification: agent?.classification ?? "external",
  timeoutSeconds: agent ? timeoutMsToSeconds(agent.requestTimeoutMs) : "30",
  signInMethod: agent ? signInMethodOf(agent) : "none",
  signIn: { token: "", oauth: oauthFieldsOf(agent?.oauth ?? null) },
  customHeaders: "",
});

export interface AgentChange extends SignInChange {
  label: string;
  cardUrl: string;
  description: string | null;
  classification: AgentClassificationValue;
  requestTimeoutMs: number;
  customHeaders?: Record<string, string>;
}

// What to send, or the first thing to fix. Blank secrets and headers are left out,
// so saving other details never clears them.
export const agentChangeFrom = (
  form: AgentForm,
  current: SavedAgent | null,
): { change: AgentChange; problem: null } | { change: null; problem: string } => {
  const currentMethod = current ? signInMethodOf(current) : "none";
  const requestTimeoutMs = secondsToTimeoutMs(form.timeoutSeconds);
  const headers = parseCustomHeaders(form.customHeaders);
  const problem =
    (!form.label.trim() ? "Enter a name for the agent." : null) ??
    (!form.cardUrl.trim() ? "Enter the Agent Card address." : null) ??
    (requestTimeoutMs === undefined ? "Enter the request timeout as a whole number of seconds." : null) ??
    signInProblems(form.signInMethod, form.signIn, currentMethod)[0] ??
    headers.error;
  if (problem || requestTimeoutMs === undefined) return { change: null, problem: problem ?? "Check the request timeout." };
  return {
    problem: null,
    change: {
      label: form.label.trim(),
      cardUrl: form.cardUrl.trim(),
      description: form.description.trim() || null,
      classification: form.classification,
      requestTimeoutMs,
      ...signInChange(form.signInMethod, form.signIn, currentMethod),
      ...(Object.keys(headers.headers).length > 0 ? { customHeaders: headers.headers } : {}),
    },
  };
};

export const agentTestSummary = (summary: { name: string; skills: readonly { name: string }[] }): string =>
  summary.skills.length > 0
    ? `Reached "${summary.name}" — ${summary.skills.map((skill) => skill.name).join(", ")}`
    : `Reached "${summary.name}"`;
