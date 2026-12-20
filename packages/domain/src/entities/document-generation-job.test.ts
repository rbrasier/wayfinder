import { describe, expect, it } from "vitest";
import {
  DOCUMENT_GENERATION_LEASE_MS,
  DOCUMENT_GENERATION_MAX_ATTEMPTS,
  documentGenerationLeaseCutoff,
  outcomeOfFailedDocumentGeneration,
} from "./document-generation-job";

describe("outcomeOfFailedDocumentGeneration", () => {
  it("retries while attempts remain", () => {
    expect(outcomeOfFailedDocumentGeneration(1)).toBe("retry");
    expect(outcomeOfFailedDocumentGeneration(DOCUMENT_GENERATION_MAX_ATTEMPTS - 1)).toBe("retry");
  });

  it("fails once the last attempt has been used", () => {
    expect(outcomeOfFailedDocumentGeneration(DOCUMENT_GENERATION_MAX_ATTEMPTS)).toBe("fail");
    expect(outcomeOfFailedDocumentGeneration(DOCUMENT_GENERATION_MAX_ATTEMPTS + 1)).toBe("fail");
  });

  it("allows three attempts", () => {
    expect(DOCUMENT_GENERATION_MAX_ATTEMPTS).toBe(3);
  });
});

describe("documentGenerationLeaseCutoff", () => {
  it("is one lease before now", () => {
    const now = new Date("2026-12-20T12:00:00Z");
    expect(documentGenerationLeaseCutoff(now)).toEqual(new Date(now.getTime() - DOCUMENT_GENERATION_LEASE_MS));
  });

  it("gives a claim fifteen minutes", () => {
    expect(DOCUMENT_GENERATION_LEASE_MS).toBe(15 * 60_000);
  });
});
