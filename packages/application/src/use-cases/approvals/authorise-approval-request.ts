import {
  domainError,
  err,
  ok,
  roleCanSend,
  type Approval,
  type IApprovalRepository,
  type ISessionParticipantRepository,
  type ISessionRepository,
  type IUserRepository,
  type Result,
  type Session,
} from "@wayfinder/domain";

interface ApprovalRequestCaller {
  userId: string;
  // A Global Admin or an oversight holder, who may act on anyone's chat.
  canOverride: boolean;
}

export interface AuthoriseForSessionInput extends ApprovalRequestCaller {
  sessionId: string;
  // When supplied, must be the flow the session is running.
  flowId?: string;
}

export interface AuthoriseForApprovalInput extends ApprovalRequestCaller {
  approvalId: string;
}

const NOT_YOURS = "You do not have permission to request approval in this chat.";

// Who may raise, read or send the approval request that gates a session.
//
// Being named on an approval grants read access to the whole chat (ADR-018), so
// naming an approver is itself a grant and needs the same standing as writing in
// the chat. The one addition is a chained approval, where the approver who has
// just decided picks the next one. Unattended runs raise requests with no caller
// at all, which is why this sits beside those use cases rather than inside them.
export class AuthoriseApprovalRequest {
  constructor(
    private readonly approvals: IApprovalRepository,
    private readonly sessions: ISessionRepository,
    private readonly participants: ISessionParticipantRepository,
    private readonly users: IUserRepository,
  ) {}

  async forSession(input: AuthoriseForSessionInput): Promise<Result<true>> {
    const session = await this.loadSession(input.sessionId);
    if (session.error) return session;
    if (input.flowId && input.flowId !== session.data.flowId) {
      return err(domainError("VALIDATION_FAILED", "This step does not belong to the chat."));
    }

    const mayWrite = await this.mayWrite(session.data, input);
    if (mayWrite.error) return mayWrite;
    if (mayWrite.data) return ok(true as const);

    const isApprover = await this.isApproverOn(session.data.id, input.userId);
    if (isApprover.error) return isApprover;
    return isApprover.data ? ok(true as const) : err(domainError("FORBIDDEN", NOT_YOURS));
  }

  async forApproval(input: AuthoriseForApprovalInput): Promise<Result<true>> {
    const found = await this.approvals.findById(input.approvalId);
    if (found.error) return found;
    if (!found.data) return err(domainError("NOT_FOUND", "Approval not found."));
    const approval = found.data;

    const session = await this.loadSession(approval.sessionId);
    if (session.error) return session;
    const mayWrite = await this.mayWrite(session.data, input);
    if (mayWrite.error) return mayWrite;
    if (mayWrite.data) return ok(true as const);

    // Moving a request that is already with someone is a reassignment, which has
    // its own, narrower rule.
    if (isSent(approval)) return err(domainError("FORBIDDEN", NOT_YOURS));
    const isApprover = await this.isApproverOn(approval.sessionId, input.userId);
    if (isApprover.error) return isApprover;
    return isApprover.data ? ok(true as const) : err(domainError("FORBIDDEN", NOT_YOURS));
  }

  private async loadSession(sessionId: string): Promise<Result<Session>> {
    const found = await this.sessions.findById(sessionId);
    if (found.error) return found;
    if (!found.data) return err(domainError("NOT_FOUND", "Session not found."));
    return ok(found.data);
  }

  private async mayWrite(session: Session, caller: ApprovalRequestCaller): Promise<Result<boolean>> {
    if (caller.canOverride || session.userId === caller.userId) return ok(true);
    const participant = await this.participants.findBySessionAndUser(session.id, caller.userId);
    if (participant.error) return participant;
    return ok(participant.data !== null && roleCanSend(participant.data.role));
  }

  private async isApproverOn(sessionId: string, userId: string): Promise<Result<boolean>> {
    const listed = await this.approvals.listBySession(sessionId);
    if (listed.error) return listed;
    const user = await this.users.findById(userId);
    if (user.error) return user;
    const email = user.data?.email.toLowerCase() ?? null;
    return ok(
      listed.data.some(
        (approval) =>
          approval.approverUserId === userId ||
          (email !== null && approval.approverEmail?.toLowerCase() === email),
      ),
    );
  }
}

const isSent = (approval: Approval): boolean =>
  approval.approverUserId !== null || approval.approverEmail !== null;
