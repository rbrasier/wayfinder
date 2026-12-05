import {
  nodeFieldSet,
  ok,
  type ApprovalChangeRequest,
  type ConversationalNodeConfig,
  type DomainError,
  type FlowContextDoc,
  type FlowNode,
  type ILanguageModel,
  type ISessionStepOutputRepository,
  type ResolvedDocumentGenerationBudget,
  type Result,
  type SessionMessage,
  type SessionStepOutput,
  type TemplateField,
} from "@wayfinder/domain";
import type { DocumentData } from "@wayfinder/shared";
import { batchTemplateFields, buildDocumentTranscript } from "./field-resolution";
import { buildStepOutputFields } from "./step-output-fields";
import { extractStructuredFields } from "./structured-fields";

export interface CaptureStructuredStepOutputInput {
  sessionId: string;
  flowId: string;
  node: FlowNode;
  messageId: string;
  contextDocs: FlowContextDoc[];
  // stepNodeId and aiPayload, when present, let capture fall back to the values
  // the step's own turns recorded (see gatheredValues).
  messages: readonly (Pick<SessionMessage, "role" | "content"> &
    Partial<Pick<SessionMessage, "stepNodeId" | "aiPayload">>)[];
  // Admin-configurable budget (ADR-027); shared with the gate and document
  // generation so structured extraction batches identically.
  budget?: ResolvedDocumentGenerationBudget;
  // Values already extracted by the pre-generation gate. When present, capture
  // persists them directly rather than re-running the (expensive) extraction.
  fieldValues?: DocumentData;
  // Approver corrections still awaiting sign-off. A structured step routed back
  // by a change request has to re-capture against it, exactly as a document step
  // has to re-render against it.
  changeRequests?: ApprovalChangeRequest[];
}

export interface CaptureStructuredStepOutputResult {
  output: SessionStepOutput;
  // Set when the extraction failed and the record was saved from the values the
  // step's own turns recorded instead: the record may be partial, and the
  // failure is the caller's to report.
  extractionError: DomainError | null;
}

const normaliseKey = (value: string): string => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");

const isBlank = (value: DocumentData[string] | undefined): boolean =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

// Scalar field values the step's assistant turns recorded in contextGathered,
// matched by field key or label; a later turn overrides an earlier one. Groups
// are left to extraction: contextGathered holds strings only.
const gatheredValues = (
  input: CaptureStructuredStepOutputInput,
  fields: TemplateField[],
): Record<string, string> => {
  const byName = new Map<string, TemplateField>();
  for (const field of fields) {
    if (field.type === "group") continue;
    byName.set(normaliseKey(field.key), field);
    byName.set(normaliseKey(field.label), field);
  }
  const values: Record<string, string> = {};
  for (const message of input.messages) {
    if (message.role !== "assistant" || message.stepNodeId !== input.node.id) continue;
    for (const item of message.aiPayload?.contextGathered ?? []) {
      const field = byName.get(normaliseKey(item.key ?? ""));
      if (field && typeof item.value === "string" && item.value.trim() !== "") values[field.key] = item.value;
    }
  }
  return values;
};

// Records a structured conversation's captured field values as a SessionStepOutput
// — the same format-neutral record a document step persists — without generating
// or storing any document (ADR-038 §3). Reuses the shared extraction path so a
// structured step is graded and captured identically to a template step.
export class CaptureStructuredStepOutput {
  constructor(
    private readonly languageModel: ILanguageModel,
    private readonly sessionStepOutputs: ISessionStepOutputRepository,
  ) {}

  async execute(
    input: CaptureStructuredStepOutputInput,
  ): Promise<Result<CaptureStructuredStepOutputResult>> {
    const config = input.node.config as unknown as ConversationalNodeConfig;
    const fields = nodeFieldSet(config);
    if (fields.length === 0) {
      return this.persist(input, fields, {}, null);
    }

    // The step's own turns already recorded most fields (aiPayload.contextGathered);
    // the extraction below re-derives them from the transcript and can come back
    // blank for a field the turn plainly recorded (seen: a list of identifiers
    // stated in the reply, its field captured as ""). Downstream steps read this record, so a
    // blank here silently starves them. Extracted values still win; the turn's
    // values fill blanks, and stand in if the extraction fails outright.
    const gathered = gatheredValues(input, fields);
    const valuesResult = await this.resolveValues(input, config, fields);
    if (valuesResult.error) {
      if (Object.keys(gathered).length === 0) return valuesResult;
      return this.persist(input, fields, gathered, valuesResult.error);
    }
    const values: DocumentData = { ...valuesResult.data };
    for (const [key, value] of Object.entries(gathered)) {
      if (isBlank(values[key])) values[key] = value;
    }
    return this.persist(input, fields, values, null);
  }

  private async resolveValues(
    input: CaptureStructuredStepOutputInput,
    config: ConversationalNodeConfig,
    fields: TemplateField[],
  ): Promise<Result<DocumentData>> {
    if (input.fieldValues) return ok(input.fieldValues);

    const transcript = buildDocumentTranscript(input.messages);
    const fieldValues: DocumentData = {};
    for (const batch of batchTemplateFields(fields, input.budget?.fieldBatchSize)) {
      const batchResult = await extractStructuredFields(this.languageModel, {
        fields: batch,
        transcript,
        contextDocs: input.contextDocs,
        instruction: config.aiInstruction,
        purpose: "documentGeneration",
        changeRequests: input.changeRequests,
        contextBudgetChars: input.budget?.contextBudgetChars,
        maxPromptTokens: input.budget?.maxPromptTokens,
      });
      if (batchResult.error) return batchResult;
      Object.assign(fieldValues, batchResult.data);
    }
    return ok(fieldValues);
  }

  private async persist(
    input: CaptureStructuredStepOutputInput,
    fields: TemplateField[],
    values: DocumentData,
    extractionError: DomainError | null,
  ): Promise<Result<CaptureStructuredStepOutputResult>> {
    const created = await this.sessionStepOutputs.create({
      sessionId: input.sessionId,
      flowId: input.flowId,
      nodeId: input.node.id,
      messageId: input.messageId,
      fields: buildStepOutputFields(fields, values),
    });
    if (created.error) return created;
    return ok({ output: created.data, extractionError });
  }
}
