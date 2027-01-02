import { ok, type RemoteAgent } from "@wayfinder/domain";
import { describe, expect, it } from "vitest";
import { automationStepRejection, type AutomationStepGuardDependencies } from "./automation-step-guard";

const dependencies = (
  enabledFlags: string[],
  emailAllowedDomains: string[] = [],
): AutomationStepGuardDependencies => ({
  isFeatureEnabledForUser: async (_userId, key) => ({ data: enabledFlags.includes(key) }),
  getAutomationConfig: async () => ({ watchAllowedHosts: [], emailAllowedDomains }),
  findAgent: async (id) => ok(id === "agent-1" ? ({ id, status: "disabled" } as RemoteAgent) : null),
});

const emailConfig = (email: string) => ({
  recipients: [{ kind: "address", email }],
  subjectTemplate: "S",
  bodyTemplate: "B",
  attachStepIds: [],
});

describe("automationStepRejection", () => {
  it("lets every other step type through untouched", async () => {
    const rejection = await automationStepRejection(dependencies([]), "user-1", false, "conversational", {});

    expect(rejection).toBeNull();
  });

  it("refuses an AI task when its flag is off for the author", async () => {
    const rejection = await automationStepRejection(dependencies([]), "user-1", false, "ai_task", {});

    expect(rejection).toEqual({ code: "FORBIDDEN", message: "AI task steps are not available to you." });
  });

  it("refuses an AI task naming an agent nobody registered, but not one that is only disabled", async () => {
    const save = (agentId: string | null) =>
      automationStepRejection(dependencies(["ai_task_node", "a2a_agents"]), "user-1", false, "ai_task", {
        performer: { kind: "agent", agentId, timeLimitMinutes: 60 },
      });

    expect(await save("agent-gone")).toMatchObject({ code: "BAD_REQUEST" });
    expect(await save("agent-1")).toBeNull();
    expect(await save(null)).toBeNull();
  });

  it("refuses an AI task given to an agent when agents are off for the author, but not one for Wayfinder's AI", async () => {
    const save = (performer: Record<string, unknown>) =>
      automationStepRejection(dependencies(["ai_task_node"]), "user-1", false, "ai_task", { performer });

    expect(await save({ kind: "agent", agentId: "agent-1", timeLimitMinutes: 60 })).toEqual({
      code: "FORBIDDEN",
      message: "Agents are not available to you. Choose Wayfinder's AI for this task.",
    });
    expect(await save({ kind: "wayfinder" })).toBeNull();
  });

  it("refuses an Email step that sends outside the allowed domains", async () => {
    const rejection = await automationStepRejection(
      dependencies(["email_node"], ["agency.gov.au"]),
      "user-1",
      false,
      "email",
      emailConfig("leak@gmail.com"),
    );

    expect(rejection).toEqual({
      code: "BAD_REQUEST",
      message: "leak@gmail.com is not on an allowed email domain.",
    });
  });

  it("accepts an Email step whose addresses are allowed", async () => {
    const rejection = await automationStepRejection(
      dependencies(["email_node"], ["agency.gov.au"]),
      "user-1",
      false,
      "email",
      emailConfig("team@agency.gov.au"),
    );

    expect(rejection).toBeNull();
  });

  // A half-written step is saved as the author types; only the domain rule is
  // enforced here, completeness is the editor's and the runtime's job.
  it("does not reject an Email step for being incomplete", async () => {
    const rejection = await automationStepRejection(dependencies(["email_node"]), "user-1", false, "email", {
      recipients: [],
      subjectTemplate: "",
      bodyTemplate: "",
      attachStepIds: [],
    });

    expect(rejection).toBeNull();
  });
});
