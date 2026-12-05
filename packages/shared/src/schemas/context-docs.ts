export const CONTEXT_DOCS_ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "text/markdown",
] as const;

export type ContextDocsAllowedMimeType = (typeof CONTEXT_DOCS_ALLOWED_MIME_TYPES)[number];

export const CONTEXT_DOCS_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
