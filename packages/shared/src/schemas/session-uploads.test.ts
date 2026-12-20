import { describe, expect, it } from "vitest";
import { CONTEXT_DOCS_ALLOWED_MIME_TYPES } from "./context-docs";
import { SESSION_UPLOADS_ALLOWED_MIME_TYPES } from "./session-uploads";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Responses often arrive as workbooks alongside a proposal, so a reviewer
// must be able to attach them. The extractor reads xlsx since the
// extraction feature; v1.10.1 removed it only because extraction then failed.
describe("upload allowlists", () => {
  it("accepts xlsx in chat uploads", () => {
    expect(SESSION_UPLOADS_ALLOWED_MIME_TYPES).toContain(XLSX_MIME);
  });

  it("accepts xlsx as a flow context doc", () => {
    expect(CONTEXT_DOCS_ALLOWED_MIME_TYPES).toContain(XLSX_MIME);
  });
});
