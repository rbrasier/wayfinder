import { FLOW_ARCHIVE_LIMITS } from "@wayfinder/domain";
import type { ResolvedSession } from "@wayfinder/adapters";
import { getContainer } from "#api/lib/container";
import { withPrincipal } from "#api/lib/with-principal";
import { statusForDomainError } from "#api/lib/http-errors";
import { featureGateResponse } from "#api/lib/feature-gate-response";

// Both halves of inspect-then-commit live here, chosen by the `mode` field.
// The client holds the file and posts it twice — once to see what is in it, once
// to commit — which keeps the server stateless and means no half-imported
// archive is ever parked anywhere waiting for a decision.
type ImportMode = "inspect" | "commit";

const isImportMode = (value: unknown): value is ImportMode =>
  value === "inspect" || value === "commit";

async function handlePOST(req: Request, principal: ResolvedSession): Promise<Response> {
  const container = getContainer();

  const switchedOff = await featureGateResponse(container, principal, "flow_portability");
  if (switchedOff) return switchedOff;

  const formData = await req.formData();
  const file = formData.get("file");
  const mode = formData.get("mode");

  if (!(file instanceof File)) {
    return Response.json({ error: "No archive was provided." }, { status: 400 });
  }
  if (!isImportMode(mode)) {
    return Response.json({ error: "mode must be 'inspect' or 'commit'." }, { status: 400 });
  }

  // The compressed ceiling is applied here, at the edge, before the archive
  // reader is handed anything at all (ADR-049 §7).
  if (file.size > FLOW_ARCHIVE_LIMITS.maxArchiveBytes) {
    const limitMb = Math.floor(FLOW_ARCHIVE_LIMITS.maxArchiveBytes / (1024 * 1024));
    return Response.json(
      { error: `The archive is larger than the ${limitMb} MB limit.` },
      { status: 400 },
    );
  }

  const archive = Buffer.from(await file.arrayBuffer());

  if (mode === "inspect") {
    const inspection = await container.useCases.inspectFlowImport.execute({ archive });
    if (inspection.error) {
      return Response.json(
        { error: inspection.error.message },
        { status: statusForDomainError(inspection.error) },
      );
    }
    return Response.json(inspection.data, { status: 200 });
  }

  const imported = await container.useCases.importFlow.execute({
    archive,
    importedByUserId: principal.userId,
  });
  if (imported.error) {
    return Response.json(
      { error: imported.error.message },
      { status: statusForDomainError(imported.error) },
    );
  }

  return Response.json(
    {
      flowId: imported.data.flow.id,
      flowName: imported.data.flow.name,
      unresolved: imported.data.unresolved,
      warnings: imported.data.warnings,
    },
    { status: 201 },
  );
}

// Resolution and the audit actor scope are one operation, so a route cannot
// obtain a principal without the scope that attributes what it does (ADR-060 §3a).
export const POST = (req: Request): Promise<Response> =>
  withPrincipal(req, (principal) => handlePOST(req, principal));
