import { describe, expect, it } from "vitest";
import { contextDocIndexLabel } from "./context-doc-index-label";

describe("contextDocIndexLabel", () => {
  // A knowledge document with no chunks is never found by retrieval; the author
  // only learns that from this label.
  it("warns when the document has no indexed chunks", () => {
    expect(contextDocIndexLabel(0)).toEqual({
      text: "Not indexed",
      warning: true,
      title: "This document has no search index, so the AI will not find it. An admin can re-index it from the RAG Embeddings settings.",
    });
  });

  it("states the chunk count of an indexed document", () => {
    expect(contextDocIndexLabel(1)).toEqual({ text: "1 chunk", warning: false, title: "Indexed for search" });
    expect(contextDocIndexLabel(12)).toEqual({ text: "12 chunks", warning: false, title: "Indexed for search" });
  });

  it("shows nothing while the count is still loading", () => {
    expect(contextDocIndexLabel(undefined)).toBeNull();
  });
});
