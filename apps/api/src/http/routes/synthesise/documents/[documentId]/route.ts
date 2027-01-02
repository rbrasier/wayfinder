import { getContainer } from "#api/lib/container";
import { authoriseRunAccess } from "#api/lib/extraction-artifact-access";

// Downloads a run's input document so the operator can compare input against
// output (phase §4). Ownership is checked through the document's run, not through
// the document UUID (ADR-033 §9 — IDOR precedent).
export async function GET(
  request: Request,
  { params }: { params: Promise<{ documentId: string }> },
): Promise<Response> {
  const { documentId } = await params;
  const container = getContainer();

  const document = await container.repos.extractionRuns.getDocument(documentId);
  if (document.error) return Response.json({ error: "Server error" }, { status: 500 });
  if (!document.data) return Response.json({ error: "Document not found" }, { status: 404 });

  const access = await authoriseRunAccess(container, request, document.data.runId);
  if (!access.ok) return Response.json({ error: access.error }, { status: access.status });

  const bytes = await container.objectStorage.get(document.data.storageKey);
  if (bytes.error) {
    return Response.json({ error: "document_unavailable" }, { status: 410 });
  }

  return new Response(new Uint8Array(bytes.data), {
    status: 200,
    headers: {
      "Content-Type": document.data.mimeType,
      "Content-Disposition": `attachment; filename="${document.data.filename}"`,
      "Content-Length": String(bytes.data.length),
    },
  });
}
