import {
  buildFieldConstraintsText,
  DEFAULT_ITEM_CAP,
  domainError,
  err,
  promptValue,
  supplyingAgentOf,
  type ApprovalChangeRequest,
  type FlowContextDoc,
  type GatheredContextItem,
  type ILanguageModel,
  type IValueSetProvider,
  type Result,
  type SessionStepOutput,
  type StepOutputField,
  type TemplateField,
} from "@wayfinder/domain";
import { documentDataSchema, type DocumentData, type GroupItems } from "@wayfinder/shared";
import { inlineExternalOptions } from "../../services/external-options";

// Rough char-per-token ratio for English prose, used only to keep prompts under
// the model context window — it does not need to be exact, only conservative.
const CHARS_PER_TOKEN = 4;

// Hard cap on the combined context-document text injected into a single prompt.
// ~100k tokens, leaving generous headroom under a 200k window for the field
// constraints, transcript, and the model's structured output. Without this, a
// large reference set (e.g. a 177k-token security manual) overflows the window.
export const CONTEXT_DOCS_CHAR_BUDGET = 400_000;

// Refuse to call the model when the assembled prompt would still exceed this,
// failing with a clear message instead of letting the provider throw
// "prompt is too long".
const MAX_PROMPT_TOKENS = 180_000;

export const estimateTokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

export const buildContextDocsSection = (
  docs: FlowContextDoc[],
  maxChars: number = CONTEXT_DOCS_CHAR_BUDGET,
): string => {
  if (docs.length === 0) return "";
  let remaining = Math.max(0, maxChars);
  const lines = docs.map((doc) => {
    if (!(doc.extractionStatus === "complete" && doc.extractedText)) {
      return `- ${doc.filename}`;
    }
    if (remaining <= 0) {
      return `- ${doc.filename} [omitted: context budget exhausted]`;
    }
    const text = doc.extractedText.slice(0, remaining);
    const wasTruncated = text.length < doc.extractedText.length;
    remaining -= text.length;
    return `\n[${doc.filename}]\n${text}${wasTruncated ? "\n[Document truncated to fit the context budget.]" : ""}`;
  });
  return `\nFlow context documents:\n${lines.join("\n")}`;
};

export interface ExtractStructuredFieldsInput {
  fields: TemplateField[];
  transcript: string;
  contextDocs: FlowContextDoc[];
  instruction: string;
  purpose: string;
  // Enforcement key + dashboard attribution (ADR-026); passed straight to the
  // model call. Optional so existing callers are unaffected.
  userId?: string | null;
  flowId?: string | null;
  sessionId?: string | null;
  // Higher-priority context than the transcript: structured values captured by
  // earlier steps, then insights accumulated across the conversation. Optional
  // so document generation keeps its existing prompt byte-for-byte.
  priorStepOutputs?: SessionStepOutput[];
  insights?: GatheredContextItem[];
  // Approver corrections that have not yet been signed off. Ranked above every
  // other section because they are the one input that *contradicts* the rest:
  // the transcript and the captured step data both still state the value the
  // approver rejected.
  changeRequests?: ApprovalChangeRequest[];
  // Admin-configurable budgets (ADR-027). When omitted, the v1.49.0 module
  // constants apply so existing callers behave identically.
  contextBudgetChars?: number;
  maxPromptTokens?: number;
  // Supplies the valid set for fields bound to a lookup source. Optional so
  // callers with no external fields are unaffected (ADR-050 §4).
  valueSetProvider?: IValueSetProvider;
}

const buildStepOutputsSection = (outputs: SessionStepOutput[]): string => {
  const lines = outputs.flatMap((output) =>
    output.fields
      .filter((stepField) => stepField.value.trim().length > 0)
      .map((stepField) => `- ${stepField.label}: ${promptValue(stepField.value, supplyingAgentOf(stepField))}`),
  );
  if (lines.length === 0) return "";
  return `\nData captured by earlier steps (most reliable):\n${lines.join("\n")}`;
};

// An approver sent this work back and said what was wrong with it. Left in the
// transcript alone it reads as one more turn, competing with the originator's
// earlier and more explicit statement of the value being corrected — so it is
// lifted out, attributed to the step that raised it, and marked as overriding.
const buildChangeRequestsSection = (requests: ApprovalChangeRequest[]): string => {
  if (requests.length === 0) return "";
  const lines = requests.map((request) => `- ${request.stepName}: ${request.comment}`);
  return `\nOutstanding change requests from approvers (highest priority). These were raised after the session context below and have not yet been signed off — apply them, and where one contradicts anything else here, the change request wins:\n${lines.join("\n")}`;
};

const buildInsightsSection = (insights: GatheredContextItem[]): string => {
  const lines = insights
    .filter((insight) => insight.value.trim().length > 0)
    .map((insight) => `- ${insight.key}: ${promptValue(insight.value, insight.suppliedByAgent)}`);
  if (lines.length === 0) return "";
  return `\nInsights gathered so far:\n${lines.join("\n")}`;
};

// Narrative and section fields invert the default "extract what the user said"
// behaviour: narrative asks the model to compose prose, section asks it to make
// an include/omit decision. Only emitted when such fields exist.
const buildGenerationGuidance = (fields: TemplateField[]): string => {
  const lines: string[] = [];
  if (fields.some((field) => field.type === "narrative")) {
    lines.push(
      `\nSome fields are "narrative prose you compose" — write the finished prose yourself, grounded in the session context and any flow guidance. Do not echo the instruction back. Only leave one blank when its field is optional and the section is clearly not applicable.`,
    );
  }
  if (fields.some((field) => field.type === "section")) {
    lines.push(
      `\nSome fields decide whether to include a section — answer exactly "Yes" to include the section or "No" to omit it, based on whether the session warrants it.`,
    );
  }
  if (fields.some((field) => field.type === "group")) {
    lines.push(
      `\nSome fields are lists — return a JSON array of objects for them, one object per item, each object having exactly the item keys named in its constraints. Never exceed the stated maximum number of items. Return an empty array [] when the context contains none.`,
    );
  }
  return lines.join("\n");
};

// Shared gather-into-JSON helper used by document generation and auto nodes.
// Builds the <field_constraints> block and asks the model for a flat record
// keyed by TemplateField.key.
export const extractStructuredFields = async (
  languageModel: ILanguageModel,
  input: ExtractStructuredFieldsInput,
): Promise<Result<DocumentData>> => {
  // A small external set is inlined here so the model chooses from real values;
  // a large one is left out and caught by the step-end resolve (ADR-050 §4).
  const fields = await inlineExternalOptions(input.valueSetProvider, input.fields);
  const keys = fields.map((field) => field.key);
  const contextDocsSection = buildContextDocsSection(
    input.contextDocs,
    input.contextBudgetChars ?? CONTEXT_DOCS_CHAR_BUDGET,
  );
  const generationGuidance = buildGenerationGuidance(fields);
  const stepOutputsSection = buildStepOutputsSection(input.priorStepOutputs ?? []);
  const insightsSection = buildInsightsSection(input.insights ?? []);
  const changeRequestsSection = buildChangeRequestsSection(input.changeRequests ?? []);

  const prompt = [
    `Return a JSON object with exactly these keys: ${JSON.stringify(keys)}.`,
    `Fill each value using the session context below.`,
    `\nEach field has a required format. Reformat the information the user provided into the required format whenever you reasonably can — for example, parse a written date into DD-MM-YYYY, or format an amount as currency. Only leave a value blank when its field is marked optional and the information is genuinely missing.`,
    `\nDates are always day-first: in DD-MM-YYYY the first number is the day and the second is the month. This holds in both directions. Writing one out, "10 Aug 2026" becomes 10-08-2026, never 08-10-2026. Reading one the session already captured in that format, 10-08-2026 means 10 August 2026, never 8 October 2026. Carry such a date through exactly as written — never reorder its day and month.`,
    `\n<field_constraints>\n${buildFieldConstraintsText(fields)}\n</field_constraints>`,
    generationGuidance,
    changeRequestsSection,
    stepOutputsSection,
    insightsSection,
    contextDocsSection,
    `\nSession transcript:\n${input.transcript}`,
  ]
    .filter(Boolean)
    .join("\n");

  // The context-doc section is already budget-capped, but a very large template
  // (many field constraints) or transcript could still push a single batch over.
  // Fail with a clear message rather than letting the provider throw.
  const maxPromptTokens = input.maxPromptTokens ?? MAX_PROMPT_TOKENS;
  if (estimateTokens(input.instruction) + estimateTokens(prompt) > maxPromptTokens) {
    return err(
      domainError(
        "VALIDATION_FAILED",
        "The information for this step is too large to fit the model context, even after truncating reference documents. Reduce the flow's context documents or split the step.",
      ),
    );
  }

  const result = await languageModel.generateObject<DocumentData>({
    purpose: input.purpose,
    userId: input.userId,
    flowId: input.flowId,
    sessionId: input.sessionId,
    system: input.instruction,
    prompt,
    schema: documentDataSchema,
  });
  if (result.error) return result;

  const object = result.data.object;
  const groupFields = fields.filter((field) => field.type === "group");
  // Scalar values are trusted as-returned (unchanged from v1.49.0); only group
  // arrays are best-effort coerced — capped, invalid items dropped, sub-fields
  // blanked — so a malformed array can never fail the turn (ADR-032 §3).
  if (groupFields.length === 0) return { data: object };

  const coerced: DocumentData = { ...object };
  for (const field of groupFields) {
    coerced[field.key] = coerceGroupItems(field, object[field.key]);
  }
  return { data: coerced };
};

// Drops the group (array) entries from a DocumentData, leaving only scalar
// string values. Used at call sites that only consume scalars (grading, the
// n8n/service resolver) so their Record<string, string> typing is preserved.
export const scalarValues = (data: DocumentData): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === "string") result[key] = value;
  }
  return result;
};

// Best-effort coercion of a model-returned value for a group field into an
// array of clean item records: non-arrays become [], items past the cap are
// dropped, non-object and all-blank items are dropped, and each sub-field is
// coerced (blanked when missing/invalid). Never throws.
export const coerceGroupItems = (field: TemplateField, raw: unknown): GroupItems => {
  if (!Array.isArray(raw)) return [];
  const cap = field.itemCap ?? DEFAULT_ITEM_CAP;
  const subFields = field.itemFields ?? [];
  const items: GroupItems = [];

  for (const rawItem of raw) {
    if (items.length >= cap) break;
    if (typeof rawItem !== "object" || rawItem === null || Array.isArray(rawItem)) continue;
    const record = rawItem as Record<string, unknown>;
    const item: Record<string, string> = {};
    for (const subField of subFields) {
      item[subField.key] = coerceValue(subField, record[subField.key]);
    }
    if (Object.values(item).some((value) => value !== "")) items.push(item);
  }
  return items;
};

const coerceValue = (field: TemplateField, raw: unknown): string => {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
    return "";
  }
  const value = String(raw).trim();
  if (value === "") return "";

  if (field.options && field.options.length > 0) {
    return coerceOptions(field, value);
  }

  switch (field.type) {
    case "number":
    case "currency":
      return Number.isNaN(Number(value.replace(/[$,\s]/g, ""))) ? "" : value;
    case "email":
      return /.+@.+\..+/.test(value) ? value : "";
    case "yesno":
    case "section":
      return coerceYesNo(value);
    default:
      return value;
  }
};

const coerceOptions = (field: TemplateField, value: string): string => {
  const candidates = field.multiple ? value.split(",").map((part) => part.trim()) : [value];
  const matched = candidates
    .map((candidate) => field.options?.find((option) => option.toLowerCase() === candidate.toLowerCase()))
    .filter((option): option is string => Boolean(option));
  if (matched.length === 0) return "";
  return field.multiple ? matched.join(", ") : matched[0]!;
};

const coerceYesNo = (value: string): string => {
  const lower = value.toLowerCase();
  if (["yes", "y", "true"].includes(lower)) return "Yes";
  if (["no", "n", "false"].includes(lower)) return "No";
  return "";
};

// Best-effort coercion of an external (n8n) response against declared response
// fields. Matched, valid values are kept; missing or invalid values are blanked.
// Never throws — coercion mismatch must never fail the node.
export const coerceStructuredFields = (
  responseFields: TemplateField[],
  data: Record<string, unknown>,
): StepOutputField[] =>
  responseFields.map((field) => ({
    key: field.key,
    label: field.label,
    type: field.type,
    options: field.options,
    value: coerceValue(field, data[field.key]),
  }));

// The verbatim-only path (ADR-053 §5). `coerceValue` trims before it does
// anything else, and a trim is a transformation — so routing a verbatim-only
// connection's result through it would quietly break the guarantee an
// administrator set. Here the received string is stored exactly as it arrived.
// The publish and run gates have already refused any field type that would need
// reformatting, so there is nothing left to coerce.
export const coerceVerbatimFields = (
  responseFields: TemplateField[],
  data: Record<string, unknown>,
): StepOutputField[] =>
  responseFields.map((field) => {
    const raw = data[field.key];
    return {
      key: field.key,
      label: field.label,
      type: field.type,
      options: field.options,
      value: typeof raw === "string" ? raw : "",
    };
  });
