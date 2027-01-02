import { extendImpersonation } from "@wayfinder/domain";
import { signImpersonationTicket, verifyImpersonationTicket } from "@wayfinder/adapters";
import { getContainer } from "#api/lib/container";
import { setImpersonationCookie } from "#api/lib/impersonation-actions";
import { getImpersonationCookieFromRequest } from "#api/lib/session-token";
import { withPrincipal } from "#api/lib/with-principal";

export const POST = (req: Request): Promise<Response> =>
  withPrincipal(req, async (principal) => {
    if (!principal.impersonatorId) {
      return Response.json(
        { error: "You are not viewing as another user." },
        { status: 412 },
      );
    }

    const container = getContainer();
    const secret = container.env.BETTER_AUTH_SECRET;
    const cookieValue = getImpersonationCookieFromRequest(req);
    const ticket = cookieValue ? verifyImpersonationTicket(cookieValue, secret) : null;
    if (!ticket) {
      return Response.json({ error: "This session has ended." }, { status: 412 });
    }

    const extended = extendImpersonation(ticket);
    if (extended.error) {
      return Response.json({ error: extended.error.message }, { status: 412 });
    }

    await container.services.auditLogger.log({
      actorId: principal.impersonatorId,
      action: "impersonation.extended",
      resourceType: "user",
      resourceId: principal.userId,
      metadata: {
        impersonatorId: principal.impersonatorId,
        targetUserId: principal.userId,
        expiresAt: extended.data.expiresAt.toISOString(),
      },
    });

    const response = Response.json({
      expiresAt: extended.data.expiresAt.toISOString(),
    });
    setImpersonationCookie(
      response,
      signImpersonationTicket(extended.data, secret),
      extended.data,
    );
    return response;
  });
