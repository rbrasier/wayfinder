import { describe, expect, it } from "vitest";
import { ok, type ISessionParticipantRepository, type SessionParticipantRole } from "@wayfinder/domain";
import { AuthoriseApprovalRequest } from "./authorise-approval-request";
import { InMemoryApprovals, InMemorySessions, InMemoryUsers, session, user } from "./__fixtures__/approval-doubles";

const SESSION_ID = "session-1";
const FLOW_ID = "flow-1";

const participantsWith = (roles: Record<string, SessionParticipantRole>) =>
  ({
    findBySessionAndUser: async (_sessionId: string, userId: string) =>
      ok(roles[userId] ? { userId, role: roles[userId] } : null),
  }) as unknown as ISessionParticipantRepository;

const setUp = async () => {
  const approvals = new InMemoryApprovals();
  const sessions = new InMemorySessions();
  const users = new InMemoryUsers();
  sessions.rows.set(SESSION_ID, session({ id: SESSION_ID, flowId: FLOW_ID, userId: "owner" }));
  for (const id of ["owner", "outsider", "collaborator", "viewer", "approver", "second-approver"]) {
    users.rows.set(id, user(id, `${id}@agency.test`));
  }
  const useCase = new AuthoriseApprovalRequest(
    approvals,
    sessions,
    participantsWith({ collaborator: "collaborator", viewer: "viewer" }),
    users,
  );
  const raise = async (overrides: { approverUserId?: string; approverEmail?: string; requestedByUserId?: string } = {}) => {
    const created = await approvals.create({
      sessionId: SESSION_ID,
      flowId: FLOW_ID,
      nodeId: `node-${approvals.rows.size}`,
      requestedByUserId: "owner",
      approverSource: "first_level_supervisor",
      ...overrides,
    });
    if (created.error) throw new Error("setup failed");
    return created.data;
  };
  return { useCase, raise };
};

const forSession = (userId: string, overrides: { canOverride?: boolean; flowId?: string } = {}) => ({
  sessionId: SESSION_ID,
  userId,
  canOverride: false,
  ...overrides,
});

describe("AuthoriseApprovalRequest.forSession", () => {
  it.each(["owner", "collaborator"])("lets the %s raise a request", async (userId) => {
    const { useCase } = await setUp();
    expect((await useCase.forSession(forSession(userId))).error).toBeUndefined();
  });

  it.each(["outsider", "viewer"])("refuses the %s", async (userId) => {
    const { useCase } = await setUp();
    expect((await useCase.forSession(forSession(userId))).error?.code).toBe("FORBIDDEN");
  });

  it("lets an override holder raise a request", async () => {
    const { useCase } = await setUp();
    const result = await useCase.forSession(forSession("outsider", { canOverride: true }));
    expect(result.error).toBeUndefined();
  });

  it("lets a confirmed approver raise the next request in a chain, matched by account or by email", async () => {
    const { useCase, raise } = await setUp();
    await raise({ approverUserId: "approver" });
    await raise({ approverEmail: "Second-Approver@agency.test" });
    expect((await useCase.forSession(forSession("approver"))).error).toBeUndefined();
    expect((await useCase.forSession(forSession("second-approver"))).error).toBeUndefined();
  });

  it("refuses a flow that is not the session's, even for the owner", async () => {
    const { useCase } = await setUp();
    const result = await useCase.forSession(forSession("owner", { flowId: "another-flow" }));
    expect(result.error?.code).toBe("VALIDATION_FAILED");
  });

  it("reports a missing session", async () => {
    const { useCase } = await setUp();
    const result = await useCase.forSession({ ...forSession("owner"), sessionId: "absent" });
    expect(result.error?.code).toBe("NOT_FOUND");
  });
});

describe("AuthoriseApprovalRequest.forApproval", () => {
  it("refuses an outsider and allows the owner", async () => {
    const { useCase, raise } = await setUp();
    const approval = await raise();
    const as = (userId: string) => useCase.forApproval({ approvalId: approval.id, userId, canOverride: false });
    expect((await as("outsider")).error?.code).toBe("FORBIDDEN");
    expect((await as("owner")).error).toBeUndefined();
  });

  it("lets a chained approver send a request nobody has been asked to decide yet", async () => {
    const { useCase, raise } = await setUp();
    await raise({ approverUserId: "approver" });
    const next = await raise();
    const result = await useCase.forApproval({ approvalId: next.id, userId: "approver", canOverride: false });
    expect(result.error).toBeUndefined();
  });

  it("refuses an approver who would redirect a request already sent", async () => {
    const { useCase, raise } = await setUp();
    const sent = await raise({ approverUserId: "approver" });
    const result = await useCase.forApproval({ approvalId: sent.id, userId: "approver", canOverride: false });
    expect(result.error?.code).toBe("FORBIDDEN");
  });
});
