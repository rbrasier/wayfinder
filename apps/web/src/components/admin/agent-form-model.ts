import {
  credentialChangeFrom,
  oauthFieldsOf,
  secondsToTimeoutMs,
  type CredentialChange,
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
      "Run by another organisation, or you are not sure. Usable in flows; marked External to authors, on results and on every audit entry. A person approves each request before it is sent, unless the step's author switches that off.",
  },
  {
    value: "internal",
    label: "Internal",
    description: "Run by your own organisation. Usable in flows; marked Internal on results and on every audit entry.",
  },
];

export interface AgentDetailsForm {
  label: string;
  cardUrl: string;
  description: string;
}

export interface AgentRegistrationForm extends AgentDetailsForm {
  classification: AgentClassificationValue;
  timeoutSeconds: string;
  signInMethod: SignInMethod;
  signIn: SignInFieldValues;
  customHeaders: string;
}

// A new agent starts as external, so one nobody labelled is marked as the riskier kind.
export const EMPTY_AGENT_FORM: AgentRegistrationForm = {
  label: "",
  cardUrl: "",
  description: "",
  classification: "external",
  timeoutSeconds: "30",
  signInMethod: "none",
  signIn: { token: "", oauth: oauthFieldsOf(null) },
  customHeaders: "",
};

export const hasAgentDetails = (form: AgentDetailsForm): boolean =>
  form.label.trim() !== "" && form.cardUrl.trim() !== "";

export const agentDetailsFrom = (form: AgentDetailsForm) => ({
  label: form.label.trim(),
  cardUrl: form.cardUrl.trim(),
  description: form.description.trim() || null,
});

export interface AgentRegistration extends ReturnType<typeof agentDetailsFrom>, CredentialChange {
  classification: AgentClassificationValue;
  requestTimeoutMs: number;
}

export const INVALID_TIMEOUT = "Enter the request timeout as a whole number of seconds.";

// What registering sends, or the first thing to fix.
export const agentRegistrationFrom = (
  form: AgentRegistrationForm,
): { registration: AgentRegistration; problem: null } | { registration: null; problem: string } => {
  const requestTimeoutMs = secondsToTimeoutMs(form.timeoutSeconds);
  if (requestTimeoutMs === undefined) return { registration: null, problem: INVALID_TIMEOUT };
  const credentials = credentialChangeFrom(form.signInMethod, form.signIn, form.customHeaders, "none");
  if (credentials.problem !== null) return { registration: null, problem: credentials.problem };
  return {
    registration: {
      ...agentDetailsFrom(form),
      classification: form.classification,
      requestTimeoutMs,
      ...credentials.change,
    },
    problem: null,
  };
};

export const agentTestSummary = (summary: { name: string; skills: readonly { name: string }[] }): string =>
  summary.skills.length > 0
    ? `OK — ${summary.name}: ${summary.skills.map((skill) => skill.name).join(", ")}`
    : `OK — ${summary.name}`;
