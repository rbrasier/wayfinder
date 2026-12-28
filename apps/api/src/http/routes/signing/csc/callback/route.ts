import { redirectTo } from "#api/lib/response-helpers";
import type { ResolvedSession } from "@wayfinder/adapters";
import { getContainer } from "#api/lib/container";
import { withPrincipal } from "#api/lib/with-principal";
import { signingCallbackUrl } from "#api/lib/signing-callback";

// The signing provider's redirect back, for both OAuth legs (ADR-067 §4). The
// use case decides what happens next; this route only turns its outcome into
// where the approver's browser goes.
async function handleGET(req: Request, principal: ResolvedSession): Promise<Response> {
  const state = new URL(req.url).searchParams.get("state");
  const code = new URL(req.url).searchParams.get("code");
  const providerError = new URL(req.url).searchParams.get("error");
  const back = (query: Record<string, string>) =>
    redirectTo(new URL(`/approvals?${new URLSearchParams(query).toString()}`, req.url));

  if (providerError || !state || !code) return back({ signing: "cancelled" });

  const result = await getContainer().useCases.completeCertificateSigning.execute({
    state,
    code,
    userId: principal.userId,
    impersonatorId: principal.impersonatorId,
    redirectUri: signingCallbackUrl(),
  });
  if (result.error) return back({ signing: "failed", message: result.error.message });

  const outcome = result.data;
  if (outcome.outcome === "authorise") return redirectTo(outcome.redirectUrl);
  if (outcome.outcome === "rejected") return back({ signing: "rejected", reason: outcome.reason });
  return back({ signing: "signed", approval: outcome.approvalId });
}

export const GET = (req: Request): Promise<Response> =>
  withPrincipal(req, (principal) => handleGET(req, principal));
