import type { FieldValueSnapshot } from "./lookup-source";
import type { AgentClassification } from "./remote-agent";
import type { TemplateFieldType } from "./template-field";
import type { ToolRecordCitation } from "./tool-citation";

// Who gave a value on an AI task an agent was asked to do (ADR-071 §7). The class
// is the one the agent had at the time.
export type StepOutputSupplier =
  | {
      kind: "agent";
      // Null once the agent has been deleted.
      agentId: string | null;
      agentName: string;
      classification: AgentClassification;
      taskId: string | null;
    }
  // `noResultReason` is set when the person carried on with the fields left blank.
  | { kind: "person"; userId: string; noResultReason?: string };

export interface StepOutputField {
  key: string;
  label: string;
  type: TemplateFieldType;
  // Stays empty for an external-sourced field: the valid set lives in the source
  // and its cache, and a copy here would silently disagree with
  // `sourceRef.version` (ADR-050 §4).
  options?: string[];
  value: string;
  // Present only for a "group" field: the extracted repeating items. Additive —
  // `value` stays blank for a group, so existing rows and readers are unchanged
  // and no data migration is needed (ADR-032 Repeating Groups §4).
  items?: Array<Record<string, string>>;
  // Set by the step-end resolve for a field bound to a lookup source that
  // declares a key field. Additive on the existing jsonb, so no migration on
  // `app_session_step_outputs` (ADR-050 §3).
  valueKey?: string;
  // Which source version validated `value`. Written once and never rewritten, so
  // a later rename of the underlying record does not change history.
  sourceRef?: FieldValueSnapshot;
  // The source records behind a value captured from an MCP tool result
  // (ADR-062 §6). Additive on the existing jsonb, so no migration.
  citations?: ToolRecordCitation[];
  // Absent for a value Wayfinder's own AI or a conversation produced.
  suppliedBy?: StepOutputSupplier;
}

// The agent behind a value, when one gave it.
export const supplyingAgentOf = (field: StepOutputField): string | undefined =>
  field.suppliedBy?.kind === "agent" ? field.suppliedBy.agentName : undefined;

export interface SessionStepOutput {
  id: string;
  sessionId: string;
  flowId: string;
  nodeId: string;
  messageId: string | null;
  fields: StepOutputField[];
  createdAt: Date;
  updatedAt: Date;
}

export interface NewSessionStepOutput {
  sessionId: string;
  flowId: string;
  nodeId: string;
  messageId?: string | null;
  fields: StepOutputField[];
}
