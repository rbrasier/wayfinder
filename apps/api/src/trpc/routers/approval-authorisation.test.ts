import { describe, expect, it, vi } from "vitest";
import { domainError, err, ok } from "@wayfinder/domain";
import type { Container } from "#api/lib/container";
import { createCallerFactory, router, type TrpcContext } from "../trpc";
import { approvalRouter } from "./approval";

const createCaller = createCallerFactory(router({ approval: approvalRouter }));

const sessionId = "11111111-1111-4111-8111-111111111111";
const flowId = "22222222-2222-4222-8222-222222222222";
const nodeId = "33333333-3333-4333-8333-333333333333";
const approvalId = "44444444-4444-4444-8444-444444444444";

// The rule itself is tested in authorise-approval-request.test.ts. These prove
// that each procedure asks it, for the signed-in caller, before doing anything.
const setUp = (permissions: TrpcContext["permissions"] = new Set()) => {
  const refused = vi.fn().mockResolvedValue(err(domainError("FORBIDDEN", "Refused.")));
  const reached = vi.fn().mockResolvedValue(ok(null));
  const container = {
    services: { errorLogger: { log: async () => undefined } },
    useCases: {
      authoriseApprovalRequest: { forSession: refused, forApproval: refused },
      suggestApprover: { execute: reached },
      loadPendingApproval: { execute: reached },
      confirmAndSend: { execute: reached },
    },
  } as unknown as Container;
  const caller = createCaller({
    container,
    userId: "outsider",
    authSessionId: null,
    isAdmin: false,
    impersonatorId: null,
    impersonationCookie: null,
    permissions,
    headers: new Headers(),
  });
  return { caller, refused, reached };
};

type Caller = ReturnType<typeof setUp>["caller"];

const procedures: Array<[string, (caller: Caller) => Promise<unknown>]> = [
  ["suggest", (caller) => caller.approval.suggest({ sessionId, flowId, nodeId })],
  ["forNode", (caller) => caller.approval.forNode({ sessionId, nodeId })],
  ["confirmAndSend", (caller) => caller.approval.confirmAndSend({ approvalId, approverEmail: "a@agency.test", isOverride: true })],
];

describe("approval request procedures", () => {
  it.each(procedures)("%s stops when the caller is refused", async (_name, call) => {
    const { caller, refused, reached } = setUp();

    await expect(call(caller)).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(refused).toHaveBeenCalledWith(expect.objectContaining({ userId: "outsider", canOverride: false }));
    expect(reached).not.toHaveBeenCalled();
  });

  it.each(procedures)("%s passes on the oversight override", async (_name, call) => {
    const { caller, refused } = setUp(new Set(["admin:oversight"]));
    await call(caller).catch(() => undefined);
    expect(refused).toHaveBeenCalledWith(expect.objectContaining({ canOverride: true }));
  });
});
