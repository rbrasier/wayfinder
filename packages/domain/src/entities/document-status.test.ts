import { describe, expect, it } from "vitest";
import { DOCUMENT_GENERATION_STALE_AFTER_MS, effectiveDocumentStatus } from "./document-status";

const changedAt = new Date("2026-12-03T10:00:00Z");
const after = (milliseconds: number) => new Date(changedAt.getTime() + milliseconds);

describe("effectiveDocumentStatus", () => {
  it("reports a document pending past the stale window as failed, so it can be regenerated", () => {
    const status = effectiveDocumentStatus("pending", changedAt, after(DOCUMENT_GENERATION_STALE_AFTER_MS + 1));

    expect(status).toBe("failed");
  });

  it("keeps a document pending within the stale window", () => {
    expect(effectiveDocumentStatus("pending", changedAt, after(DOCUMENT_GENERATION_STALE_AFTER_MS))).toBe("pending");
  });

  it("allows fifteen minutes before a pending document is given up on", () => {
    expect(DOCUMENT_GENERATION_STALE_AFTER_MS).toBe(15 * 60_000);
  });

  it("keeps a pending document with no recorded change time pending", () => {
    expect(effectiveDocumentStatus("pending", null, after(DOCUMENT_GENERATION_STALE_AFTER_MS * 10))).toBe("pending");
  });

  it("never rewrites a settled status", () => {
    const later = after(DOCUMENT_GENERATION_STALE_AFTER_MS * 10);

    expect(effectiveDocumentStatus("complete", changedAt, later)).toBe("complete");
    expect(effectiveDocumentStatus("failed", changedAt, later)).toBe("failed");
    expect(effectiveDocumentStatus(null, changedAt, later)).toBeNull();
  });
});
