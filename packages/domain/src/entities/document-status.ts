import type { DocumentStatus } from "./session-message";

// Generation after Proceed runs in the background of the web process, so a
// restart mid-generation leaves the status at "pending" with nothing left to
// settle it. Past this window the document is reported as failed, which offers
// the regenerate action. It must stay above the slowest real generation on a
// large template, or a live generation would be offered for regeneration too.
export const DOCUMENT_GENERATION_STALE_AFTER_MS = 15 * 60_000;

export const effectiveDocumentStatus = (
  status: DocumentStatus | null,
  statusChangedAt: Date | null,
  now: Date,
): DocumentStatus | null => {
  if (status !== "pending" || !statusChangedAt) return status;
  const pendingForMs = now.getTime() - statusChangedAt.getTime();
  return pendingForMs > DOCUMENT_GENERATION_STALE_AFTER_MS ? "failed" : "pending";
};
