import type {
  IAuditLogger,
  ILogger,
  IRemoteAgentClient,
  RemoteAgent,
  RemoteAgentCallContext,
  RemoteAgentMessage,
  RemoteAgentSnapshot,
  RemoteAgentSummary,
  Result,
} from "@wayfinder/domain";

// Writes one `core_audit_log` row per message sent to an agent, successful or not
// (ADR-071 §7). Wrapping the client is what guarantees no path sends unrecorded.
// The text itself is left out: it holds case details, which are kept on the task
// and deleted with it, while audit rows are not.
export class AuditingAgentClient implements IRemoteAgentClient {
  constructor(
    private readonly inner: IRemoteAgentClient,
    private readonly auditLogger: IAuditLogger,
    private readonly logger: ILogger,
  ) {}

  describe(agent: RemoteAgent): Promise<Result<RemoteAgentSummary>> {
    return this.inner.describe(agent);
  }

  getTask(agent: RemoteAgent, taskId: string): Promise<Result<RemoteAgentSnapshot>> {
    return this.inner.getTask(agent, taskId);
  }

  cancelTask(agent: RemoteAgent, taskId: string): Promise<Result<void>> {
    return this.inner.cancelTask(agent, taskId);
  }

  async sendMessage(
    agent: RemoteAgent,
    message: RemoteAgentMessage,
    context: RemoteAgentCallContext,
  ): Promise<Result<RemoteAgentSnapshot>> {
    const sent = await this.inner.sendMessage(agent, message, context);
    const logged = await this.auditLogger.log({
      actorId: context.actorId,
      action: "agent.message.sent",
      resourceType: "agent",
      resourceId: agent.id,
      metadata: {
        agentName: agent.label,
        agentClassification: agent.classification,
        sessionId: context.sessionId,
        flowId: context.flowId,
        nodeId: context.nodeId,
        agentTaskId: context.agentTaskId,
        messageId: message.messageId,
        remoteTaskId: sent.data?.taskId ?? message.taskId,
        messageChars: message.text.length,
        outcome: sent.error ? "error" : "ok",
        errorMessage: sent.error?.message ?? null,
      },
    });
    // The message has gone by now; failing the call would not un-send it.
    if (logged.error) {
      this.logger.error("Failed to audit a message to an agent.", { agentId: agent.id, reason: logged.error.message });
    }
    return sent;
  }
}
