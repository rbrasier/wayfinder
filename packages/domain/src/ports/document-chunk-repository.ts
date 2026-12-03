import type { NewDocumentChunk, RetrievedChunk } from "../entities/document-chunk";
import type { Result } from "../result";

export interface DocumentChunkSearch {
  // Flow-scoped sources (flow_context_doc, template) are matched against flowId;
  // session uploads are matched against sessionId. Either may be null to skip
  // that scope. Results from both scopes are unioned and ranked by similarity.
  flowId: string | null;
  sessionId: string | null;
  embedding: number[];
  limit: number;
  minSimilarity: number;
}

export interface IDocumentChunkRepository {
  insertMany(chunks: NewDocumentChunk[]): Promise<Result<void>>;
  deleteByStoragePath(storagePath: string): Promise<Result<void>>;
  search(input: DocumentChunkSearch): Promise<Result<RetrievedChunk[]>>;
  // Distinct source documents with an active chunk not embedded by `modelKey` —
  // those that will not match queries until re-indexed.
  countDocumentsEmbeddedWithOtherModel(modelKey: string): Promise<Result<number>>;
  // Stamps `modelKey` on chunks and chunk versions written before the label
  // existed. Idempotent: labelled rows are left alone.
  labelUnlabelledEmbeddings(modelKey: string): Promise<Result<void>>;
  // Active chunks per source document of one flow's knowledge, so an author can
  // see whether each upload was indexed. Documents with no chunks are absent.
  countActiveChunksByFlow(flowId: string): Promise<Result<FlowChunkCount[]>>;
}

export interface FlowChunkCount {
  storagePath: string;
  chunks: number;
}
