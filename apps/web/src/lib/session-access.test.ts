import { describe, expect, it, vi } from "vitest";
import { accessError, authorizeSessionAccess } from "./session-access";
import type { AgentTask } from "@wayfinder/domain";
import type { Container } from "./container";

const SESSION = { id: "s1", userId: "owner", flowId: "f1", status: "active" };
const FLOW = { id: "f1", ownerUserId: "owner", visibility: "private" };

interface FakeOptions {
  sessionFound?: boolean;
  getSessionError?: boolean;
  agentTasks?: Partial<AgentTask>[];
  resolveAccess?: (input: { isApprover: boolean }) => Promise<unknown>;
  access?: { error?: unknown; data?: { canSend: boolean; readOnly: boolean } };
}

const buildContainer = (options: FakeOptions): Container => {
  const {
    sessionFound = true,
    getSessionError = false,
    access = { data: { canSend: true, readOnly: false } },
  } = options;
  return {
    useCases: {
      getSession: {
        execute: async () =>
          getSessionError
            ? { error: { code: "INFRA_FAILURE", message: "boom" } }
            : { data: sessionFound ? { session: SESSION, flow: FLOW } : null },
      },
      resolveSessionAccess: {
        execute: options.resolveAccess ?? (async () => access),
      },
    },
    repos: {
      approvals: { listBySession: async () => ({ data: [] }) },
      agentTasks: { listBySession: async () => ({ data: options.agentTasks ?? [] }) },
      users: { findById: async () => ({ data: { email: "a@b.c" } }) },
    },
  } as unknown as Container;
};

describe("authorizeSessionAccess", () => {
  it("authorises a member with send access", async () => {
    const result = await authorizeSessionAccess(buildContainer({}), "s1", "u1", false, {
      requireSend: true,
      allowApprover: false,
    });
    expect(result).toEqual({ authorized: true, readOnly: false });
  });

  it("rejects a non-member (resolveSessionAccess returns FORBIDDEN)", async () => {
    const container = buildContainer({ access: { error: { code: "FORBIDDEN", message: "no" } } });
    const result = await authorizeSessionAccess(container, "s1", "attacker", false, {
      requireSend: false,
      allowApprover: true,
    });
    expect(result).toEqual({ authorized: false, status: 403 });
  });

  it("rejects a read-only participant on a write action", async () => {
    const container = buildContainer({ access: { data: { canSend: false, readOnly: true } } });
    const result = await authorizeSessionAccess(container, "s1", "viewer", false, {
      requireSend: true,
      allowApprover: false,
    });
    expect(result).toEqual({ authorized: false, status: 403 });
  });

  it("allows a read-only participant on a read action", async () => {
    const container = buildContainer({ access: { data: { canSend: false, readOnly: true } } });
    const result = await authorizeSessionAccess(container, "s1", "viewer", false, {
      requireSend: false,
      allowApprover: true,
    });
    expect(result).toEqual({ authorized: true, readOnly: true });
  });

  it("returns 404 when the session does not exist", async () => {
    const result = await authorizeSessionAccess(buildContainer({ sessionFound: false }), "s1", "u1", false, {
      requireSend: false,
      allowApprover: false,
    });
    expect(result).toEqual({ authorized: false, status: 404 });
  });

  it("returns 500 when the session load errors", async () => {
    const result = await authorizeSessionAccess(buildContainer({ getSessionError: true }), "s1", "u1", false, {
      requireSend: false,
      allowApprover: false,
    });
    expect(result).toEqual({ authorized: false, status: 500 });
  });
});

describe("authorizeSessionAccess — ownership override (ADR-066 §4)", () => {
  it("hands the override to resolveSessionAccess so an oversight holder is treated as an admin", async () => {
    const container = buildContainer({});
    const execute = vi.spyOn(container.useCases.resolveSessionAccess, "execute");

    await authorizeSessionAccess(container, "s1", "overseer", true, { requireSend: false, allowApprover: true });

    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ userId: "overseer", isAdmin: true }));
  });
});

describe("accessError", () => {
  it("maps status codes to messages", () => {
    expect(accessError(404)).toBe("Session not found");
    expect(accessError(403)).toBe("Forbidden");
    expect(accessError(500)).toBe("Server error");
  });
});

describe("reading a chat to help an agent (ADR-071 §6)", () => {
  const readAs = async (userId: string, agentTasks: Partial<AgentTask>[]) => {
    const container = buildContainer({
      agentTasks,
      resolveAccess: async ({ isApprover }) =>
        isApprover ? { data: { canSend: false, readOnly: true } } : { error: { code: "FORBIDDEN", message: "no" } },
    });
    const result = await authorizeSessionAccess(container, "s1", userId, false, { requireSend: false, allowApprover: true });
    return result.authorized;
  };
  const replied = [{ at: "", from: "person" as const, userId: "helper", text: "Yes" }];

  it.each<[string, Partial<AgentTask>, boolean]>([
    ["the person the agent waits for", { state: "needs_result", awaitingUserId: "helper", exchange: [] }, true],
    ["someone who has answered it and may be asked again", { state: "working", awaitingUserId: null, exchange: replied }, true],
    ["whoever approved sending it, while the agent works", { state: "working", awaitingUserId: null, approvedByUserId: "helper", exchange: [] }, true],
    ["nobody else", { state: "needs_result", awaitingUserId: "someone", exchange: [] }, false],
    ["nobody once the task has finished", { state: "succeeded", awaitingUserId: null, exchange: replied }, false],
  ])("lets in %s", async (_name, task, expected) => {
    expect(await readAs("helper", [task])).toBe(expected);
  });
});
