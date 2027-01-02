import { describe, expect, it, vi } from "vitest";
import { domainError, err, ok, type IRemoteAgentClient, type RemoteAgent } from "@wayfinder/domain";
import { AuditingAgentClient } from "./auditing-agent-client";

const agent = { id: "agent-1", label: "Fraud check", classification: "external" } as RemoteAgent;
const message = { messageId: "message-1", text: "Check Acme", data: null, taskId: null, contextId: null };
const context = { actorId: "user-1", sessionId: "s", flowId: "f", nodeId: "n", agentTaskId: "t" };

const build = (sendMessage: IRemoteAgentClient["sendMessage"], log = vi.fn().mockResolvedValue(ok(true))) => {
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
  const inner = { sendMessage } as unknown as IRemoteAgentClient;
  return { client: new AuditingAgentClient(inner, { log } as never, logger as never), log, logger };
};

describe("AuditingAgentClient", () => {
  it("records who was messaged, for what, and that the agent was external, but not the case details", async () => {
    const { client, log } = build(vi.fn().mockResolvedValue(ok({ status: "working", taskId: "remote-1" })));

    await client.sendMessage(agent, message, context);

    expect(log).toHaveBeenCalledWith({
      actorId: "user-1",
      action: "agent.message.sent",
      resourceType: "agent",
      resourceId: "agent-1",
      metadata: expect.objectContaining({
        agentName: "Fraud check",
        agentClassification: "external",
        sessionId: "s",
        agentTaskId: "t",
        messageId: "message-1",
        messageChars: 10,
        outcome: "ok",
      }),
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Acme");
  });

  it("records a failed send too, and never fails the call over the audit write", async () => {
    const log = vi.fn().mockResolvedValue(err(domainError("INFRA_FAILURE", "audit down")));
    const { client, logger } = build(vi.fn().mockResolvedValue(err(domainError("INFRA_FAILURE", "timed out"))), log);

    const sent = await client.sendMessage(agent, message, context);

    expect(sent.error?.message).toBe("timed out");
    expect(log.mock.calls[0]![0].metadata).toMatchObject({ outcome: "error", errorMessage: "timed out" });
    expect(logger.error).toHaveBeenCalled();
  });
});
