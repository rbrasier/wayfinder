import { describe, expect, it, vi } from "vitest";
import { domainError, err, ok, type NewRemoteAgent, type RemoteAgent, type RemoteAgentUpdate } from "@wayfinder/domain";
import { DeleteRemoteAgent, RegisterRemoteAgent, SetRemoteAgentStatus, TestRemoteAgent, UpdateRemoteAgent } from "./remote-agents";

const stored = (overrides: Partial<RemoteAgent> = {}): RemoteAgent => ({
  id: "agent-1",
  label: "Fraud check",
  cardUrl: "https://risk.example/card.json",
  description: null,
  classification: "external",
  status: "active",
  requestTimeoutMs: 30_000,
  hasCredential: false,
  customHeaderNames: [],
  oauth: null,
  createdByUserId: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...overrides,
});

const build = (agent: RemoteAgent | null = stored()) => {
  const agents = {
    create: vi.fn(async (_input: NewRemoteAgent) => ok(stored())),
    update: vi.fn(async (_id: string, _patch: RemoteAgentUpdate) => ok(stored())),
    findById: vi.fn(async () => ok(agent)),
    list: vi.fn(),
    setStatus: vi.fn(async (_id: string, status: RemoteAgent["status"]) => ok(stored({ status }))),
    delete: vi.fn(async () => ok(undefined)),
  };
  const secrets = { get: vi.fn(), set: vi.fn(async () => ok(undefined)) };
  return { agents, secrets };
};

const details = { label: " Fraud check ", cardUrl: " https://risk.example/card.json " };

describe("RegisterRemoteAgent", () => {
  it("trims the details and stores the sign-in apart from the agent", async () => {
    const { agents, secrets } = build();

    await new RegisterRemoteAgent(agents as never, secrets as never).execute({ ...details, bearerToken: "token" });

    expect(agents.create.mock.calls[0]![0]).toMatchObject({
      label: "Fraud check",
      cardUrl: "https://risk.example/card.json",
    });
    expect(JSON.stringify(agents.create.mock.calls)).not.toContain("token");
    expect(secrets.set).toHaveBeenCalledWith("agent-1", expect.objectContaining({ bearerToken: "token" }));
  });

  it.each([
    ["a blank name", { label: " " }],
    ["an address that is not http(s)", { cardUrl: "file:///etc/passwd" }],
    ["a timeout past the maximum", { requestTimeoutMs: 600_000 }],
    ["a header the protocol sets itself", { customHeaders: { "A2A-Version": "9" } }],
  ])("refuses %s", async (_name, change) => {
    const { agents, secrets } = build();

    const result = await new RegisterRemoteAgent(agents as never, secrets as never).execute({ ...details, ...change });

    expect(result.error?.code).toBe("VALIDATION_FAILED");
    expect(agents.create).not.toHaveBeenCalled();
  });
});

describe("UpdateRemoteAgent", () => {
  it("leaves the stored sign-in alone when none is sent", async () => {
    const { agents, secrets } = build(stored({ hasCredential: true }));

    await new UpdateRemoteAgent(agents as never, secrets as never).execute({ id: "agent-1", classification: "internal" });

    expect(agents.update).toHaveBeenCalledWith("agent-1", expect.objectContaining({ classification: "internal" }));
    expect(secrets.set).not.toHaveBeenCalled();
  });

  it("reports an agent that does not exist", async () => {
    const { agents, secrets } = build(null);

    const result = await new UpdateRemoteAgent(agents as never, secrets as never).execute({ id: "agent-1", label: "x" });

    expect(result.error?.code).toBe("NOT_FOUND");
  });
});

describe("TestRemoteAgent, SetRemoteAgentStatus and DeleteRemoteAgent", () => {
  it("reads the agent's own description, giving it no work", async () => {
    const { agents } = build();
    const summary = { name: "Fraud agent", description: "", skills: [] };
    const client = { describe: vi.fn(async () => ok(summary)), sendMessage: vi.fn() };

    const result = await new TestRemoteAgent(agents as never, client as never).execute("agent-1");

    expect(result.data).toEqual(summary);
    expect(client.sendMessage).not.toHaveBeenCalled();
  });

  it("passes on a refusal to delete an agent in use", async () => {
    const { agents } = build();
    agents.delete.mockResolvedValueOnce(err(domainError("CONFLICT", "in use")) as never);

    expect((await new DeleteRemoteAgent(agents as never).execute("agent-1")).error?.code).toBe("CONFLICT");
    expect((await new SetRemoteAgentStatus(agents as never).execute({ id: "agent-1", status: "disabled" })).data?.status).toBe("disabled");
  });
});
