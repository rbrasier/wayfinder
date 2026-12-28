import { resolveChangeRequests } from "@wayfinder/application";
import type { ConversationalNodeConfig, SessionDocument } from "@wayfinder/domain";
import type { ResolvedSession } from "@wayfinder/adapters";
import { getContainer } from "#api/lib/container";
import { withPrincipal } from "#api/lib/with-principal";
import { accessError, authorizeSessionAccess } from "#api/lib/session-access";
import { resolveCanOversee } from "#api/lib/oversight";

async function handleGET(
  req: Request,
  principal: ResolvedSession,
  { params }: { params: Promise<{ documentId: string }> },
): Promise<Response> {
  const { documentId } = await params;
  const container = getContainer();


  const messageResult = await container.repos.sessionMessages.findById(documentId);
  if (messageResult.error) {
    return Response.json({ error: "Server error" }, { status: 500 });
  }
  if (!messageResult.data || !messageResult.data.document) {
    return Response.json({ error: "Document not found" }, { status: 404 });
  }

  const message = messageResult.data;
  const documentMeta = message.document!;

  // Collaborative sessions: any participant of the document's session may
  // download it. Authorise against participant membership (scaling wall #11) —
  // knowing the message UUID is not itself authorisation.
  const canOverride = await resolveCanOversee(container, principal);
  const access = await authorizeSessionAccess(container, message.sessionId, principal.userId, canOverride, {
    requireSend: false,
    allowApprover: true,
  });
  if (!access.authorized) {
    return Response.json({ error: accessError(access.status) }, { status: access.status });
  }

  // `?format=pdf` serves the PDF an approval step rendered on signing (ADR-067
  // §3) — the signed record itself once a certificate signature exists.
  if (new URL(req.url).searchParams.get("format") === "pdf") {
    return servePdf(container, documentMeta);
  }

  const { storagePath, filename } = documentMeta;

  const getResult = await container.objectStorage.get(storagePath);
  if (getResult.error) {
    return Response.json(
      { error: "document_unavailable", hint: "regenerate" },
      { status: 410 },
    );
  }

  return new Response(new Uint8Array(getResult.data), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(getResult.data.length),
    },
  });
}

async function servePdf(
  container: ReturnType<typeof getContainer>,
  documentMeta: SessionDocument,
): Promise<Response> {
  const pdfPath = documentMeta.pdf?.storagePath;
  if (!pdfPath) return Response.json({ error: "No PDF for this document" }, { status: 404 });

  const pdfResult = await container.objectStorage.get(pdfPath);
  if (pdfResult.error) return Response.json({ error: "document_unavailable" }, { status: 410 });

  const filename = documentMeta.filename.replace(/\.[a-z0-9]+$/i, "") + ".pdf";
  return new Response(new Uint8Array(pdfResult.data), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(pdfResult.data.length),
    },
  });
}

async function handlePOST(
  req: Request,
  principal: ResolvedSession,
  { params }: { params: Promise<{ documentId: string }> },
): Promise<Response> {
  const { documentId } = await params;
  const container = getContainer();


  const messageResult = await container.repos.sessionMessages.findById(documentId);
  if (messageResult.error || !messageResult.data) {
    return Response.json({ error: "Document not found" }, { status: 404 });
  }

  const message = messageResult.data;
  const sessionResult = await container.repos.sessions.findById(message.sessionId);
  if (sessionResult.error || !sessionResult.data) {
    return Response.json({ error: "Session not found" }, { status: 404 });
  }

  const session = sessionResult.data;

  // Collaborative sessions: any participant with send access may regenerate a
  // document, mirroring the write access on the stream route. Authorise against
  // participant membership, not knowledge of the message UUID.
  const detailResult = await container.useCases.getSession.execute(session.id);
  if (detailResult.error || !detailResult.data) {
    return Response.json({ error: "Failed to load session" }, { status: 500 });
  }

  const { flow, nodes, messages } = detailResult.data;

  const accessResult = await container.useCases.resolveSessionAccess.execute({
    session: detailResult.data.session,
    flow,
    userId: principal.userId,
    isAdmin: principal.isAdmin,
    isApprover: false,
    hasInvite: false,
  });
  if (accessResult.error || !accessResult.data.canSend) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  const node = nodes.find((n) => n.id === message.stepNodeId);
  if (!node) {
    return Response.json({ error: "Node not found" }, { status: 404 });
  }

  const nodeConfig = node.config as unknown as ConversationalNodeConfig;
  if (!nodeConfig.documentTemplatePath) {
    return Response.json({ error: "No template configured for this node" }, { status: 422 });
  }

  await container.repos.sessionMessages
    .updateDocumentStatus(documentId, "pending")
    .catch(() => undefined);

  // The reported defect: work routed back here by a change request regenerated
  // from the conversation alone, reproducing exactly what the approver rejected.
  const changeRequests = await resolveChangeRequests(
    container.repos.approvals,
    container.repos.flowNodes,
    { sessionId: session.id, flowId: flow.id },
  );

  const result = await container.useCases.generateDocument.execute({
    messageId: documentId,
    sessionId: session.id,
    messages,
    flow,
    node,
    userId: principal.userId,
    changeRequests,
  });

  if (result.error) {
    await container.repos.sessionMessages
      .updateDocumentStatus(documentId, "failed")
      .catch(() => undefined);
    return Response.json({ error: result.error.message }, { status: 500 });
  }

  return Response.json({ ok: true, filename: result.data.document.filename });
}

// Resolution and the audit actor scope are one operation, so a route cannot
// obtain a principal without the scope that attributes what it does (ADR-060 §3a).
export const GET = (
  req: Request,
  context: { params: Promise<{ documentId: string }> },
): Promise<Response> =>
  withPrincipal(req, (principal) => handleGET(req, principal, context));
export const POST = (
  req: Request,
  context: { params: Promise<{ documentId: string }> },
): Promise<Response> =>
  withPrincipal(req, (principal) => handlePOST(req, principal, context));
