import { isAgentTaskOpen } from "@wayfinder/domain";
import type { Container } from "./container";

export type SessionAccessOutcome =
  | { authorized: true; readOnly: boolean }
  | { authorized: false; status: 403 | 404 | 500 };

export const accessError = (status: 403 | 404 | 500): string => {
  if (status === 404) return "Session not found";
  if (status === 403) return "Forbidden";
  return "Server error";
};

interface AuthorizeOptions {
  // Write actions (upload, delete, regenerate) require send access; a read-only
  // participant is rejected. Reads pass false so viewers still get the resource.
  requireSend: boolean;
  // Read paths honour the grant to whoever has been asked to act, so an assigned
  // approver can view the documents they are signing off on without being a stored
  // participant. Write paths pass false — the grant is read-only.
  allowApprover: boolean;
}

// Authorises a request against a session's participant membership (scaling wall
// #11), mirroring the chat-stream route. Used by the raw REST routes that serve
// session-scoped uploads and generated documents so that knowing a UUID is not
// itself authorisation.
export const authorizeSessionAccess = async (
  container: Container,
  sessionId: string,
  userId: string,
  // True for a Global Admin or an admin:oversight holder (ADR-066 §4); the
  // REST routes compute it with `resolveCanOversee`.
  canOverride: boolean,
  options: AuthorizeOptions,
): Promise<SessionAccessOutcome> => {
  const sessionResult = await container.useCases.getSession.execute(sessionId);
  if (sessionResult.error) return { authorized: false, status: 500 };
  if (!sessionResult.data) return { authorized: false, status: 404 };

  const { session, flow } = sessionResult.data;
  const isOwnerOrAdmin = canOverride || session.userId === userId;
  const isApprover =
    options.allowApprover && !isOwnerOrAdmin
      ? await viewerIsAskedToAct(container, userId, session.id)
      : false;

  const accessResult = await container.useCases.resolveSessionAccess.execute({
    session,
    flow,
    userId,
    isAdmin: canOverride,
    isApprover,
    hasInvite: false,
  });
  if (accessResult.error) return { authorized: false, status: 403 };
  if (options.requireSend && !accessResult.data.canSend) {
    return { authorized: false, status: 403 };
  }
  return { authorized: true, readOnly: accessResult.data.readOnly };
};

// Whoever has been asked to do something on a session may read it without being a
// stored participant: an approver (ADR-018), matched by user id or by the email the
// approval was assigned to before they had an account, or a person an agent's task
// needs, for as long as that task is open (ADR-071 §6).
export const viewerIsAskedToAct = async (
  container: Container,
  userId: string,
  sessionId: string,
): Promise<boolean> => {
  const [approvals, agentTasks, user] = await Promise.all([
    container.repos.approvals.listBySession(sessionId),
    container.repos.agentTasks.listBySession(sessionId),
    container.repos.users.findById(userId),
  ]);
  const helpsAgent = (agentTasks.error ? [] : agentTasks.data).some(
    (task) =>
      isAgentTaskOpen(task.state) &&
      (task.awaitingUserId === userId ||
        task.approvedByUserId === userId ||
        task.exchange.some((entry) => entry.userId === userId)),
  );
  if (helpsAgent) return true;
  const email = user.error ? null : (user.data?.email ?? null);
  return (approvals.error ? [] : approvals.data).some(
    (approval) => approval.approverUserId === userId || (email !== null && approval.approverEmail === email),
  );
};
