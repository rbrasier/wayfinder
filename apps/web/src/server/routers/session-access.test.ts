import { describe, expect, it, vi } from "vitest";
import { issueSessionInvite } from "@wayfinder/adapters";
import { ResolveSessionAccess } from "@wayfinder/application";
import { ok, type FlowVisibility, type PermissionKey } from "@wayfinder/domain";
import type { Container } from "@/lib/container";
import { createCallerFactory, router } from "../trpc";
import { sessionRouter } from "./session";

const createCaller = createCallerFactory(router({ session: sessionRouter }));

const sessionId = "11111111-1111-4111-8111-111111111111";
const flowId = "22222222-2222-4222-8222-222222222222";
const SECRET = "test-secret";

interface Scenario {
  visibility: FlowVisibility;
  userId?: string;
  permissions?: PermissionKey[];
  organisations?: Record<string, string>;
  namedOnFlow?: string[];
}

const setUp = (scenario: Scenario) => {
  const enrol = vi.fn(async (input: { role: string }) => ok(input));
  const startSession = vi.fn().mockResolvedValue(ok({ id: sessionId }));
  const flow = {
    id: flowId,
    ownerUserId: "owner",
    status: "published",
    visibility: scenario.visibility,
    permissions: (scenario.namedOnFlow ?? []).map((userId) => ({ userId, role: "viewer" })),
  };
  const session = { id: sessionId, flowId, userId: "owner", status: "active" };
  const container = {
    env: { BETTER_AUTH_SECRET: SECRET },
    services: { errorLogger: { log: async () => undefined } },
    repos: {
      flows: { findById: async () => ok(flow) },
      approvals: { listBySession: async () => ok([]) },
      agentTasks: { listBySession: async () => ok([]) },
      users: {
        findById: async () => ok({ email: "someone@agency.test" }),
        findByIds: async (ids: string[]) =>
          ok(ids.map((id) => ({ id, name: id, organisationId: scenario.organisations?.[id] ?? null }))),
      },
    },
    useCases: {
      getSession: { execute: async () => ok({ session, flow, messages: [], nodes: [], edges: [] }) },
      resolveGroupAuthorization: { execute: async () => ok({ memberships: [], isGlobalAdmin: false }) },
      resolveSessionAccess: new ResolveSessionAccess(
        { findBySessionAndUser: async () => ok(null), enrol } as never,
        { log: async () => ok(true as const) },
      ),
      startSession: { execute: startSession },
    },
  } as unknown as Container;
  const caller = createCaller({
    container,
    userId: scenario.userId ?? "visitor",
    authSessionId: null,
    isAdmin: false,
    impersonatorId: null,
    impersonationCookie: null,
    permissions: new Set(scenario.permissions ?? ["chat:create"]),
    headers: new Headers(),
  });
  return { caller, enrol, startSession };
};

describe("session.get and the Collaborate link", () => {
  it("refuses a signed-in visitor who only knows the chat's address", async () => {
    const { caller, enrol } = setUp({ visibility: { kind: "global" } });
    await expect(caller.session.get({ sessionId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(enrol).not.toHaveBeenCalled();
  });

  it("enrols a visitor whose link carries the owner's invite", async () => {
    const owner = setUp({ visibility: { kind: "global" }, userId: "owner" });
    const { collaborateInvite } = await owner.caller.session.get({ sessionId });

    const { caller, enrol } = setUp({ visibility: { kind: "global" } });
    const result = await caller.session.get({ sessionId, invite: collaborateInvite! });

    expect(enrol).toHaveBeenCalledOnce();
    expect(result.readOnly).toBe(false);
    // A collaborator cannot go on to invite others.
    expect(result.collaborateInvite).toBeNull();
  });

  it("refuses an invite issued for another chat", async () => {
    const { caller } = setUp({ visibility: { kind: "global" } });
    const invite = issueSessionInvite("another-session", new Date(), SECRET);
    await expect(caller.session.get({ sessionId, invite })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("never opens a flow the visitor may not see, even with an invite", async () => {
    const { caller } = setUp({ visibility: { kind: "private" } });
    const invite = issueSessionInvite(sessionId, new Date(), SECRET);
    await expect(caller.session.get({ sessionId, invite })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("session.create", () => {
  const organisation: FlowVisibility = { kind: "organisation" };

  it.each<[string, Scenario]>([
    ["a private flow", { visibility: { kind: "private" } }],
    ["a flow shared with a group they are not in", { visibility: { kind: "group", groupIds: ["group-1"] } }],
    ["another organisation's flow", { visibility: organisation, organisations: { owner: "org-1", visitor: "org-2" } }],
  ])("refuses to start %s", async (_name, scenario) => {
    const { caller, startSession } = setUp(scenario);
    await expect(caller.session.create({ flowId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(startSession).not.toHaveBeenCalled();
  });

  it.each<[string, Scenario]>([
    ["a flow open to everyone", { visibility: { kind: "global" } }],
    ["their own private flow", { visibility: { kind: "private" }, userId: "owner" }],
    ["their organisation's flow", { visibility: organisation, organisations: { owner: "org-1", visitor: "org-1" } }],
    ["a private flow they are named on", { visibility: { kind: "private" }, namedOnFlow: ["visitor"] }],
    ["any flow, with oversight", { visibility: { kind: "private" }, permissions: ["chat:create", "admin:oversight"] }],
  ])("starts %s", async (_name, scenario) => {
    const { caller, startSession } = setUp(scenario);
    await caller.session.create({ flowId });
    expect(startSession).toHaveBeenCalledOnce();
  });

  it("refuses a caller without the Create chats permission", async () => {
    const { caller, startSession } = setUp({ visibility: { kind: "global" }, permissions: [] });
    await expect(caller.session.create({ flowId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(startSession).not.toHaveBeenCalled();
  });
});
