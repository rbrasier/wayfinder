import {
  aiTaskPerformerOf,
  isEmailAddressAllowed,
  type AiTaskNodeConfig,
  type AutomationConfig,
  type EmailRecipient,
  type RemoteAgent,
  type Result,
} from "@wayfinder/domain";

export interface AutomationStepGuardDependencies {
  isFeatureEnabledForUser: (
    userId: string,
    key: string,
    isAdmin: boolean,
  ) => Promise<{ data?: boolean; error?: unknown }>;
  getAutomationConfig: () => Promise<AutomationConfig>;
  findAgent: (id: string) => Promise<Result<RemoteAgent | null>>;
}

export interface AutomationStepRejection {
  code: "FORBIDDEN" | "BAD_REQUEST";
  message: string;
}

const STEP_FLAGS: Record<string, { flag: string; label: string }> = {
  ai_task: { flag: "ai_task_node", label: "AI task" },
  email: { flag: "email_node", label: "Email" },
};

// The server-side half of the AI task and Email editors (ADR-065 §6a): the
// author must hold the step's flag, an Email step may only name fixed addresses on
// an allowed domain, and an AI task may only be given to an agent by an author who
// holds a2a_agents, and only to a registered one. A disabled
// one can still be saved, so the step stays editable; publishing refuses it. Null
// means the save may go ahead.
export const automationStepRejection = async (
  dependencies: AutomationStepGuardDependencies,
  userId: string,
  isAdmin: boolean,
  type: string | undefined,
  config: Record<string, unknown> | undefined,
): Promise<AutomationStepRejection | null> => {
  const step = type ? STEP_FLAGS[type] : undefined;
  if (!step) return null;

  const enabled = await dependencies.isFeatureEnabledForUser(userId, step.flag, isAdmin);
  if (enabled.error || enabled.data !== true) {
    return { code: "FORBIDDEN", message: `${step.label} steps are not available to you.` };
  }
  if (!config) return null;
  return type === "email"
    ? emailRejection(dependencies, config)
    : agentRejection(dependencies, userId, isAdmin, config);
};

const agentRejection = async (
  dependencies: AutomationStepGuardDependencies,
  userId: string,
  isAdmin: boolean,
  config: Record<string, unknown>,
): Promise<AutomationStepRejection | null> => {
  const performer = aiTaskPerformerOf(config as unknown as AiTaskNodeConfig);
  if (performer.kind !== "agent") return null;
  const enabled = await dependencies.isFeatureEnabledForUser(userId, "a2a_agents", isAdmin);
  if (enabled.error || enabled.data !== true) {
    return { code: "FORBIDDEN", message: "Agents are not available to you. Choose Wayfinder's AI for this task." };
  }
  if (!performer.agentId) return null;
  const agent = await dependencies.findAgent(performer.agentId);
  if (agent.data) return null;
  return { code: "BAD_REQUEST", message: "The agent chosen for this task is not registered." };
};

const emailRejection = async (
  dependencies: AutomationStepGuardDependencies,
  config: Record<string, unknown>,
): Promise<AutomationStepRejection | null> => {
  const { emailAllowedDomains } = await dependencies.getAutomationConfig();
  const recipients = Array.isArray(config.recipients) ? (config.recipients as EmailRecipient[]) : [];
  const blocked = recipients.find(
    (recipient) => recipient.kind === "address" && !isEmailAddressAllowed(recipient.email, emailAllowedDomains),
  );
  if (!blocked || blocked.kind !== "address") return null;
  return { code: "BAD_REQUEST", message: `${blocked.email} is not on an allowed email domain.` };
};
