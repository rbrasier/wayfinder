import type { ExtractionRun } from "@wayfinder/domain";
import type { Container } from "#api/lib/container";
import {
  getImpersonationCookieFromRequest,
  getSessionTokenFromRequest,
} from "#api/lib/session-token";
import { canEditFlow } from "#api/trpc/routers/flow";
import { resolveCanOversee } from "#api/lib/oversight";

export type RunAccess =
  | { ok: true; run: ExtractionRun; userId: string; isAdmin: boolean }
  | { ok: false; status: number; error: string };

// Shared authorisation for every run-artifact REST endpoint (ADR-033 §9): a valid
// session, the extraction_flows flag, and run-ownership through the owning flow's
// edit gate. Knowing a run/document UUID is never itself authorisation — the
// session-REST IDOR fix (v1.59.0) is the cautionary precedent.
export const authoriseRunAccess = async (
  container: Container,
  request: Request,
  runId: string,
): Promise<RunAccess> => {
  const token = getSessionTokenFromRequest(request);
  if (!token) return { ok: false, status: 401, error: "Unauthorized" };

  const session = await container.resolveSession(token, getImpersonationCookieFromRequest(request));
  if (!session) return { ok: false, status: 401, error: "Unauthorized" };

  const flagEnabled = await container.useCases.isFeatureEnabledForUser.execute(
    session.userId,
    "extraction_flows",
    session.isAdmin,
  );
  if (flagEnabled.error || !flagEnabled.data) {
    return { ok: false, status: 403, error: "Forbidden" };
  }

  const run = await container.repos.extractionRuns.getRun(runId);
  if (run.error) return { ok: false, status: 404, error: "Run not found" };

  if (!(await canEditFlow(container, run.data.flowId, session.userId, await resolveCanOversee(container, session)))) {
    return { ok: false, status: 403, error: "Forbidden" };
  }

  return { ok: true, run: run.data, userId: session.userId, isAdmin: session.isAdmin };
};
