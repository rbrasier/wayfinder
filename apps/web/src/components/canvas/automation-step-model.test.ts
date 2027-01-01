import { describe, expect, it } from "vitest";
import type { PriorStepField } from "@wayfinder/domain";
import {
  aiTaskConfigFromForm,
  aiTaskFormFromConfig,
  emailConfigFromForm,
  emailFormFromConfig,
  aiTaskInputOptions,
  inputSourceFrom,
  inputSourceValue,
  placeholderOptions,
  aiTaskReviewEnabled,
  withAiTaskReview,
  withAiTaskPerformer,
  timeLimitMinutesFrom,
  timeLimitParts,
} from "./automation-step-model";

const priorFields: PriorStepField[] = [
  {
    nodeId: "node-1",
    stepLabel: "1. Intake",
    stepNumber: 1,
    stepName: "Intake",
    field: { key: "transcript", label: "Transcript", type: "narrative" },
  },
];

const hearing = { key: "hearing_id", label: "Hearing", type: "text" as const, required: true };
const context = { priorStepFields: priorFields, triggerInputs: [hearing] };

describe("aiTaskFormFromConfig", () => {
  it("opens a new step accepting all inputs, with sensible defaults", () => {
    const form = aiTaskFormFromConfig({});

    expect(form).toEqual({
      performer: { kind: "wayfinder", agentId: "", timeLimitMinutes: 60, asksBeforeSending: true, allowsNoResult: false },
      instruction: "",
      acceptAllInputs: true,
      inputs: [],
      outputLines: [],
      confidenceThreshold: 0,
      reviewer: { mode: "run_owner" },
      skillRefs: [],
      allowedMcpToolRefs: [],
    });
  });

  it("reads a step that picked its inputs back as those picks, with skills and tools", () => {
    const form = aiTaskFormFromConfig({
      instruction: "Summarise.",
      inputFields: [{ key: "transcript", label: "Transcript", type: "text", optional: false, raw: "Transcript" }],
      inputFieldValues: { transcript: { kind: "step_field", nodeId: "node-1", fieldKey: "transcript" } },
      structuredFields: [{ key: "summary", label: "Summary", type: "narrative", optional: false, raw: "Summary (narrative)" }],
      confidenceThreshold: 70,
      reviewer: { mode: "user", userId: "user-1" },
      skillRefs: ["skill-1"],
      allowedMcpToolRefs: [{ serverId: "server-1", toolName: "search" }],
    });

    expect(form.acceptAllInputs).toBe(false);
    expect(form.inputs).toEqual([{ kind: "step_field", nodeId: "node-1", fieldKey: "transcript" }]);
    expect(form.outputLines).toEqual(["Summary (narrative)"]);
    expect(form.skillRefs).toEqual(["skill-1"]);
    expect(form.allowedMcpToolRefs).toEqual([{ serverId: "server-1", toolName: "search" }]);
  });
});

describe("aiTaskFormFromConfig with a field saved without its raw line", () => {
  it("reads the field by its label rather than failing", () => {
    const form = aiTaskFormFromConfig({
      structuredFields: [{ key: "summary", label: "Summary", type: "narrative" }],
    });

    expect(form.outputLines).toEqual(["Summary"]);
  });
});

describe("aiTaskConfigFromForm", () => {
  const form = {
    performer: {
      kind: "wayfinder" as const,
      agentId: "",
      timeLimitMinutes: 60,
      asksBeforeSending: true,
      allowsNoResult: false,
    },
    instruction: "Summarise.",
    acceptAllInputs: false,
    inputs: [
      { kind: "step_field" as const, nodeId: "node-1", fieldKey: "transcript" },
      { kind: "trigger_input" as const, inputKey: "hearing_id" },
    ],
    outputLines: ["Summary (narrative)"],
    confidenceThreshold: 80,
    reviewer: { mode: "run_owner" as const },
    skillRefs: ["skill-1"],
    allowedMcpToolRefs: [],
  };

  it("names each picked input after its field and keeps where it comes from", () => {
    const { config, problems } = aiTaskConfigFromForm(form, context);

    expect(problems).toEqual([]);
    expect(config.inputMode).toBe("selected");
    expect(config.inputFields?.map((field) => [field.key, field.label])).toEqual([
      ["transcript", "Transcript"],
      ["hearing", "Hearing"],
    ]);
    expect(config.inputFieldValues).toEqual({
      transcript: { kind: "step_field", nodeId: "node-1", fieldKey: "transcript" },
      hearing: { kind: "trigger_input", inputKey: "hearing_id" },
    });
    expect(config.skillRefs).toEqual(["skill-1"]);
  });

  it("stores no picked inputs while it accepts all", () => {
    const { config } = aiTaskConfigFromForm({ ...form, acceptAllInputs: true }, context);

    expect(config.inputMode).toBe("all");
    expect(config.inputFields).toEqual([]);
    expect(config.inputFieldValues).toEqual({});
  });

  it("files each problem under its field, in the order the editor shows them", () => {
    const { problems } = aiTaskConfigFromForm(
      { ...form, instruction: "", inputs: [], outputLines: [], confidenceThreshold: 120 },
      context,
    );

    expect(problems).toEqual([
      { field: "instruction", message: "Add an instruction for the AI task." },
      { field: "inputs", message: "Pick at least one input, or accept all inputs." },
      { field: "outputs", message: "Add at least one output field." },
      { field: "threshold", message: "The confidence threshold must be between 0 and 100." },
    ]);
  });

  it("names the output row that is wrong and why", () => {
    const { problems } = aiTaskConfigFromForm({ ...form, outputLines: ["Summary (narrative)", " (number)"] }, context);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ field: "outputs", outputRow: 1 });
    expect(problems[0]!.message).not.toBe("");
  });
});

describe("aiTaskInputOptions", () => {
  it("offers trigger inputs, then each earlier step's fields grouped under the step", () => {
    expect(aiTaskInputOptions(priorFields, [hearing])).toEqual([
      { label: "Trigger inputs", options: [{ value: "input:hearing_id", label: "Hearing (text)" }] },
      {
        label: "1. Intake",
        options: [{ value: "step:node-1:transcript", label: "1. Intake — Transcript (narrative)" }],
      },
    ]);
  });

  it("round-trips a choice through its option value", () => {
    const source = { kind: "step_field" as const, nodeId: "node-1", fieldKey: "transcript" };

    expect(inputSourceFrom(inputSourceValue(source))).toEqual(source);
    expect(inputSourceFrom(inputSourceValue({ kind: "trigger_input", inputKey: "hearing_id" }))).toEqual({
      kind: "trigger_input",
      inputKey: "hearing_id",
    });
    expect(inputSourceFrom("nonsense")).toBeNull();
  });
});

describe("email form", () => {
  it("round-trips a config", () => {
    const config = {
      recipients: [{ kind: "address" as const, email: "team@agency.gov.au" }],
      subjectTemplate: "Summary",
      bodyTemplate: "Body",
      attachStepIds: ["node-1"],
    };

    const { config: rebuilt, problems } = emailConfigFromForm(emailFormFromConfig(config), []);

    expect(problems).toEqual([]);
    expect(rebuilt).toEqual(config);
  });

  it("flags a fixed address outside the allowed domains", () => {
    const form = emailFormFromConfig({
      recipients: [{ kind: "address", email: "x@gmail.com" }],
      subjectTemplate: "S",
      bodyTemplate: "B",
      attachStepIds: [],
    });

    expect(emailConfigFromForm(form, ["agency.gov.au"]).problems).toEqual([
      { field: "recipients", message: "x@gmail.com is not on an allowed email domain." },
    ]);
  });
});

describe("placeholderOptions", () => {
  it("offers a token for every earlier step field, labelled by step", () => {
    const prior: PriorStepField[] = [
      {
        nodeId: "node-1",
        stepLabel: "1. Summarise",
        stepNumber: 1,
        stepName: "Summarise",
        field: { key: "summary", label: "Summary", type: "narrative" },
      },
    ];

    expect(placeholderOptions(prior, [], new Map([["node-1", "summarise"]]))).toEqual([
      { label: "1. Summarise → Summary", token: "{{ summarise.summary }}" },
    ]);
  });

  it("skips a field whose step has no key yet", () => {
    expect(placeholderOptions(priorFields, [], new Map())).toEqual([]);
  });

  it("offers the flow's trigger inputs first", () => {
    expect(
      placeholderOptions([], [{ key: "hearing_id", label: "Hearing", type: "text", required: true }], new Map()),
    ).toEqual([{ label: "Trigger input → Hearing", token: "{{ input.hearing_id }}" }]);
  });
});

describe("AI task review switch", () => {
  const form = aiTaskFormFromConfig({});

  it("starts off: a new AI task proceeds with whatever it produced", () => {
    expect(form.confidenceThreshold).toBe(0);
    expect(aiTaskReviewEnabled(form)).toBe(false);
  });

  it("turning review on starts the threshold at 80, and turning it off lets everything through", () => {
    const on = withAiTaskReview(form, true);
    expect(on.confidenceThreshold).toBe(80);
    expect(aiTaskReviewEnabled(on)).toBe(true);

    expect(withAiTaskReview({ ...on, confidenceThreshold: 65 }, true).confidenceThreshold).toBe(65);
    expect(withAiTaskReview(on, false).confidenceThreshold).toBe(0);
  });
});

describe("an AI task given to an agent", () => {
  const opened = aiTaskFormFromConfig({
    instruction: "Score it.",
    structuredFields: [{ key: "score", label: "Score", type: "text", optional: false, raw: "Score" }],
    confidenceThreshold: 80,
    skillRefs: ["skill-1"],
    allowedMcpToolRefs: [{ serverId: "server-1", toolName: "search" }],
  });
  const chosen = withAiTaskPerformer(opened, "agent");
  const form = { ...chosen, performer: { ...chosen.performer, agentId: "agent-1" } };

  it("saves the agent and its time limit, and drops what an agent does not use", () => {
    const { config, problems } = aiTaskConfigFromForm(form, context);

    expect(config.performer).toEqual({ kind: "agent", agentId: "agent-1", timeLimitMinutes: 60 });
    expect(config).toMatchObject({ inputMode: "selected", confidenceThreshold: 0, skillRefs: [], allowedMcpToolRefs: [] });
    expect(problems).toEqual([]);
  });

  it("reads back as saved", () => {
    const { config } = aiTaskConfigFromForm(form, context);

    expect(aiTaskFormFromConfig(config as unknown as Record<string, unknown>).performer).toEqual(form.performer);
  });

  it("saves the approval and no-result choices only when they differ from the safe default", () => {
    const relaxed = { ...form, performer: { ...form.performer, asksBeforeSending: false, allowsNoResult: true } };
    const { config } = aiTaskConfigFromForm(relaxed, context);

    expect(config.performer).toMatchObject({ sendsWithoutApproval: true, allowsNoResult: true });
    expect(aiTaskFormFromConfig(config as unknown as Record<string, unknown>).performer).toEqual(relaxed.performer);
  });

  it("asks for an agent first when none is chosen", () => {
    const { problems } = aiTaskConfigFromForm({ ...chosen, instruction: "" }, context);

    expect(problems.map((problem) => problem.field)).toEqual(["performer", "instruction"]);
  });

  it("keeps the review and tools for a switch back to Wayfinder's AI, and saves no performer then", () => {
    const { config } = aiTaskConfigFromForm({ ...withAiTaskPerformer(form, "wayfinder"), acceptAllInputs: true }, context);

    expect(config).toMatchObject({ confidenceThreshold: 80, skillRefs: ["skill-1"] });
    expect(config).not.toHaveProperty("performer");
  });
});

describe("the agent time limit", () => {
  it.each([
    [60, { amount: 1, unit: "hours" }],
    [90, { amount: 90, unit: "minutes" }],
    [10_080, { amount: 7, unit: "days" }],
    [0, { amount: 0, unit: "minutes" }],
  ] as const)("shows %i minutes in the largest whole unit", (minutes, parts) => {
    expect(timeLimitParts(minutes)).toEqual(parts);
    expect(timeLimitMinutesFrom(parts.amount, parts.unit)).toBe(minutes);
  });
});
