import type { MessageRole } from "./conversation";
import type { McpToolCallRecord } from "./mcp-server";
import type { CitedSource } from "./tool-citation";

export type { MessageRole };

// One before/after value pair changed within a single manual edit.
export interface DocumentFieldChange {
  key: string;
  previousValue: string;
  newValue: string;
}

// A durable metadata-history entry for one manual field edit. Survives later
// regeneration (which clears the live edited stamps but never the history).
export interface DocumentEdit {
  editedAt: string;
  editedByUserId: string | null;
  storagePath: string;
  changes: DocumentFieldChange[];
}

export interface SessionDocument {
  filename: string;
  storagePath: string;
  summary: string | null;
  generatedAt: string;
  // Live edit stamps — set on a manual edit, cleared by regeneration.
  editedAt?: string | null;
  editedByUserId?: string | null;
  // Append-only audit of manual edits; preserved across regeneration.
  editHistory?: DocumentEdit[];
  // The PDF rendering of this document, present once an approval step converted
  // it on signing (ADR-067 §3). Absent for every document that never did.
  pdf?: SessionDocumentPdf;
}

// `rendered`: regenerated on each decision (attestation / drawn). `frozen`: the
// signed record once a certificate signature exists — never regenerated
// (ADR-068 §1). `superseded`: a frozen PDF a later change request replaced.
// `failed`: conversion was attempted and did not produce a PDF.
export type SessionDocumentPdfStatus = "rendered" | "frozen" | "superseded" | "failed";

export interface SessionDocumentPdf {
  storagePath: string | null;
  sha256: string | null;
  generatedAt: string;
  status: SessionDocumentPdfStatus;
  // Why conversion failed, when it did. Shown to the operator, never a stack.
  failureReason?: string | null;
  // Set once frozen for certificate signing (ADR-068 §1): when, and where on
  // the page each signature slot's marker landed.
  frozenAt?: string | null;
  slotAnchors?: Record<string, SlotAnchor>;
}

export interface SlotAnchor {
  page: number;
  x: number;
  y: number;
}

export interface DocumentGenerationConfidence {
  guidanceAlignmentConfidence: number;
  guidanceAlignmentRationale: string;
  criteriaAlignmentConfidence: number;
  criteriaAlignmentRationale: string;
}

export interface GatheredContextItem {
  readonly key: string;
  readonly value: string;
  // Set when a registered agent gave the value, so prompts can label it as data
  // from outside (ADR-071 §5).
  readonly suppliedByAgent?: string;
}

export interface AiTurnPayload {
  response: string;
  rationale: string;
  // Null when nothing scored the step: a registered agent, or a person, gave the
  // result (ADR-071 §8).
  stepCompleteConfidence: number | null;
  contextGathered: GatheredContextItem[];
  documentGenerationConfidence?: DocumentGenerationConfidence | null;
  // Audit trail for the conversational tool-loop pre-pass (ADR-032): the tool
  // calls whose results shaped this step. Absent on turns that called no tools.
  toolCalls?: McpToolCallRecord[];
  // The source records the reply cited by marker (ADR-062 §6). Absent on turns
  // that cited none.
  citations?: CitedSource[];
  // What the readiness gate found still outstanding on this turn, and how many
  // chunks retrieval returned above threshold. Both are written for the
  // `knowledge_gap` capture rule (ADR-057 §1), which has no other source: the
  // gate's finding is otherwise rendered into prose and discarded, and retrieval
  // results are not persisted anywhere. Absent on turns written before this
  // release, which reads as "not recorded" and never as a gap.
  missingInformation?: string[];
  retrievedChunkCount?: number;
}

// A turn the model took, which always scores the step.
export type ScoredTurnPayload = AiTurnPayload & { stepCompleteConfidence: number };

export type DocumentStatus = "pending" | "complete" | "failed";

export interface SessionMessage {
  id: string;
  sessionId: string;
  role: MessageRole;
  content: string;
  // The human who sent this message. Null for assistant/system messages and
  // for legacy rows created before collaborative sessions existed.
  senderUserId: string | null;
  confidence: number | null;
  stepNodeId: string | null;
  document: SessionDocument | null;
  documentStatus: DocumentStatus | null;
  aiPayload: AiTurnPayload | null;
  // Monotonic per-session cursor assigned by the database on insert. Drives
  // lossless SSE replay (Last-Event-ID) and incremental delta fetches. Optional
  // because rows constructed in tests or read before this column existed may
  // omit it; the DB always assigns one.
  seq?: number;
  createdAt: Date;
}

export interface NewSessionMessage {
  sessionId: string;
  role: MessageRole;
  content: string;
  senderUserId?: string | null;
  confidence?: number | null;
  stepNodeId?: string | null;
  document?: SessionDocument | null;
  documentStatus?: DocumentStatus | null;
  aiPayload?: AiTurnPayload | null;
}
