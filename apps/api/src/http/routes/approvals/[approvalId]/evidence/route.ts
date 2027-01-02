import type { ResolvedSession } from "@wayfinder/adapters";
import { getContainer } from "#api/lib/container";
import { withPrincipal } from "#api/lib/with-principal";
import { resolveCanOversee } from "#api/lib/oversight";
import { accessError, authorizeSessionAccess } from "#api/lib/session-access";

// Serves the file filed as proof that an approval happened off system
// (ADR-055 §7).
//
// Authorised through the approval's own session rather than through the
// approval's assignee list: the evidence is part of that session's governed
// record, so everyone who can read the chat can read what was filed against it —
// including the operator who filed it, who is not the approver and would fail an
// assignee-only check. Knowing the id is not itself authorisation.
async function handleGET(
  req: Request,
  principal: ResolvedSession,
  { params }: { params: Promise<{ approvalId: string }> },
): Promise<Response> {
  const { approvalId } = await params;
  const container = getContainer();

  const approvalResult = await container.repos.approvals.findById(approvalId);
  if (approvalResult.error) return Response.json({ error: "Server error" }, { status: 500 });

  const approval = approvalResult.data;
  if (!approval) return Response.json({ error: "Approval not found" }, { status: 404 });

  const access = await authorizeSessionAccess(
    container,
    approval.sessionId,
    principal.userId,
    await resolveCanOversee(container, principal),
    { requireSend: false, allowApprover: true },
  );
  if (!access.authorized) {
    return Response.json({ error: accessError(access.status) }, { status: access.status });
  }

  if (!approval.offSystemEvidenceStoragePath) {
    return Response.json({ error: "No evidence filed on this approval" }, { status: 404 });
  }

  const bytes = await container.objectStorage.get(approval.offSystemEvidenceStoragePath);
  if (bytes.error) return Response.json({ error: "Evidence not found" }, { status: 404 });

  const filename = approval.offSystemEvidenceFilename ?? "approval-evidence";
  return new Response(new Uint8Array(bytes.data), {
    headers: {
      "Content-Type": approval.offSystemEvidenceMimeType ?? "application/octet-stream",
      // Always an attachment: the file is arbitrary uploaded content, and
      // rendering it inline would run it on this origin.
      "Content-Disposition": `attachment; filename="${filename.replace(/"/g, "")}"`,
      "Content-Length": String(bytes.data.byteLength),
    },
  }) as Response;
}

// Resolution and the audit actor scope are one operation, so a route cannot
// obtain a principal without the scope that attributes what it does (ADR-060 §3a).
export const GET = (
  req: Request,
  context: { params: Promise<{ approvalId: string }> },
): Promise<Response> =>
  withPrincipal(req, (principal) => handleGET(req, principal, context));
