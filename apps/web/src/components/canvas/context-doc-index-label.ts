export interface ContextDocIndexLabel {
  text: string;
  warning: boolean;
  title: string;
}

// Retrieval only finds a knowledge document through its chunks, so one with none
// is silently invisible to the AI; the chip says so.
export const contextDocIndexLabel = (chunks: number | undefined): ContextDocIndexLabel | null => {
  if (chunks === undefined) return null;
  if (chunks === 0) {
    return {
      text: "Not indexed",
      warning: true,
      title:
        "This document has no search index, so the AI will not find it. An admin can re-index it from the RAG Embeddings settings.",
    };
  }
  return { text: `${chunks} ${chunks === 1 ? "chunk" : "chunks"}`, warning: false, title: "Indexed for search" };
};
