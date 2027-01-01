import {
  agentAnswerText,
  agentRequestData,
  agentRequestText,
  mapAgentAnswer,
  MAX_AGENT_ANSWER_CHARS,
  asksBeforeSendingToAgent,
  ok,
  type AgentExchangeEntry,
  type AgentTask,
  type AgentTaskNeed,
  type AgentTaskPatch,
  type AgentTaskState,
  type AiTaskNodeConfig,
  type IAgentTaskRepository,
  type ILogger,
  type IRemoteAgentClient,
  type IReportingLineResolver,
  type ISessionRepository,
  type IUnitOfWork,
  type RemoteAgent,
  type RemoteAgentMessage,
  type RemoteAgentSnapshot,
  type Result,
  type Session,
} from "@wayfinder/domain";
import { findCallableAgent, type AgentLookup } from "../../services/find-callable-agent";
import { clearPendingExecution } from "../../services/pending-executions";
import type { SessionGraphDependencies } from "../../services/resolve-session-graph";
import type { IUnattendedIncidentNotifier } from "../notifications/notify-unattended-incident";
import { findTaskNode, isSessionOnTask } from "./agent-task-context";
import { askPerson } from "./ask-person";
import { recordAgentResult } from "./record-agent-result";

export interface AdvanceAgentTasksDependencies {
  agentTasks: IAgentTaskRepository;
  agentLookup: AgentLookup;
  client: IRemoteAgentClient;
  sessions: Pick<ISessionRepository, "findById" | "update">;
  unitOfWork: IUnitOfWork;
  graph: SessionGraphDependencies;
  reportingLines: IReportingLineResolver;
  incidents: IUnattendedIncidentNotifier;
  // Drives the run on from a finished step.
  continueRun: (sessionId: string) => Promise<Result<unknown>>;
  // Tells anyone with the chat open that something moved.
  onChanged: (sessionId: string) => void;
  logger: ILogger;
  newId: () => string;
  now: () => Date;
}

const DEFAULT_BATCH = 20;
// Longer than the longest request an admin may allow plus the work around it, so a
// task is only taken over from a worker that died.
const CLAIM_LEASE_MS = 5 * 60_000;
const MIN_POLL_GAP_MS = 5_000;

const UNCERTAIN_SEND = "It isn't known whether the agent received the last message, so it was not sent again.";
const NO_TASK_GIVEN = "The agent accepted the message but gave no task to follow.";

// Works the tasks handed to registered agents (ADR-071 §3, §4): sends, polls,
// stores the answer or asks a person, and moves the run on. Called on every
// scheduler tick, and for one task straight after a start or a reply.
export class AdvanceAgentTasks {
  constructor(private readonly dependencies: AdvanceAgentTasksDependencies) {}

  async execute(input: { limit?: number } = {}): Promise<Result<{ worked: number }>> {
    const claimed = await this.dependencies.agentTasks.claimDue({
      ...this.claimWindow(),
      limit: input.limit ?? DEFAULT_BATCH,
    });
    if (claimed.error) return claimed;
    await Promise.all(claimed.data.map((task) => this.work(task)));
    return ok({ worked: claimed.data.length });
  }

  async executeOne(taskId: string): Promise<Result<{ worked: number }>> {
    const claimed = await this.dependencies.agentTasks.claimOne(taskId, this.claimWindow());
    if (claimed.error) return claimed;
    if (!claimed.data) return ok({ worked: 0 });
    await this.work(claimed.data);
    return ok({ worked: 1 });
  }

  private claimWindow() {
    const now = this.dependencies.now();
    return {
      now,
      polledBefore: new Date(now.getTime() - MIN_POLL_GAP_MS),
      claimExpiredBefore: new Date(now.getTime() - CLAIM_LEASE_MS),
    };
  }

  // A task that cannot be worked keeps its lease until it expires, then is tried
  // again; one bad row never stops the others.
  private async work(task: AgentTask): Promise<void> {
    const session = await this.dependencies.sessions.findById(task.sessionId);
    if (session.error || !session.data) {
      this.warn(task, "Could not load the session of an agent task.", session.error?.message);
      return;
    }
    const worked =
      task.state === "succeeded" ? await this.moveOn(task, session.data) : await this.workOpen(task, session.data);
    if (worked.error) this.warn(task, "Could not work an agent task.", worked.error.message);
  }

  private async workOpen(task: AgentTask, session: Session): Promise<Result<unknown>> {
    if (!isSessionOnTask(session, task)) return this.abandon(task, session);
    if (task.state === "sending") return this.askForResult(task, session, UNCERTAIN_SEND);
    if (task.state !== "queued" && task.state !== "working") return this.patch(task, {});

    const found = await findCallableAgent(this.dependencies.agentLookup, task.agentId);
    if (found.error) return found;
    const { agent, unavailable } = found.data;
    if (!agent) return this.askForResult(task, session, unavailable);
    if (task.deadlineAt.getTime() <= this.dependencies.now().getTime()) {
      await this.cancelRemote(task, agent);
      return this.askForResult(task, session, `${task.agentName} did not finish within the time limit.`);
    }
    const needsApproval = await this.needsApproval(task, session, agent);
    if (needsApproval.error) return needsApproval;
    if (needsApproval.data) return this.waitForPerson(task, session, "approval", {});
    return task.state === "queued" ? this.send(task, session, agent) : this.poll(task, session, agent);
  }

  // Nothing goes to an external agent until a person agrees to it, unless the step's
  // author switched that off (ADR-071 §2). Read from the agent as it is now, so one
  // marked external while the task waited counts. Replies need no second approval: a
  // person types each one knowing it is sent.
  private async needsApproval(task: AgentTask, session: Session, agent: RemoteAgent): Promise<Result<boolean>> {
    const isFirstSend = task.outboundMessageId === null && task.approvedAt === null;
    if (agent.classification !== "external" || !isFirstSend) return ok(false);
    const node = await findTaskNode(this.dependencies.graph, session, task);
    if (node.error) return node;
    return ok(!node.data || asksBeforeSendingToAgent(node.data.config as unknown as AiTaskNodeConfig));
  }

  private async send(task: AgentTask, session: Session, agent: RemoteAgent): Promise<Result<unknown>> {
    const reply = task.exchange.at(-1)?.from === "person" ? task.exchange.at(-1)! : null;
    const message: RemoteAgentMessage = {
      messageId: this.dependencies.newId(),
      text: reply?.text ?? agentRequestText(task.request),
      data: reply ? null : agentRequestData(task.request),
      taskId: task.remoteTaskId,
      contextId: task.remoteContextId,
    };
    // Committed before the request goes: a row found here later may or may not
    // have been received, and is never sent again.
    const sending = await this.dependencies.agentTasks.transition(task.id, ["queued"], {
      state: "sending",
      outboundMessageId: message.messageId,
      exchange: reply ? task.exchange : [...task.exchange, this.entry("wayfinder", message.text)],
    });
    if (sending.error || !sending.data) return sending;

    const sent = await this.dependencies.client.sendMessage(agent, message, {
      actorId: reply?.userId ?? task.actorId,
      sessionId: task.sessionId,
      flowId: task.flowId,
      nodeId: task.nodeId,
      agentTaskId: task.id,
    });
    if (sent.error) return this.askForResult(sending.data, session, sent.error.message);
    return this.apply(sending.data, session, sent.data);
  }

  private async poll(task: AgentTask, session: Session, agent: RemoteAgent): Promise<Result<unknown>> {
    if (!task.remoteTaskId) return this.askForResult(task, session, NO_TASK_GIVEN);
    const polled = await this.dependencies.client.getTask(agent, task.remoteTaskId);
    // Asking again is harmless, so a failed poll waits for the next one.
    if (polled.error) {
      this.warn(task, "Could not check on an agent task.", polled.error.message);
      return this.patch(task, { lastPolledAt: this.dependencies.now() });
    }
    return this.apply(task, session, polled.data);
  }

  private async apply(task: AgentTask, session: Session, snapshot: RemoteAgentSnapshot): Promise<Result<unknown>> {
    const remote: AgentTaskPatch = {
      remoteTaskId: snapshot.taskId ?? task.remoteTaskId,
      remoteContextId: snapshot.contextId ?? task.remoteContextId,
      lastPolledAt: this.dependencies.now(),
    };
    if (snapshot.status === "completed") return this.complete(task, session, snapshot, remote);
    if (snapshot.status === "failed") {
      return this.askForResult(task, session, snapshot.statusText, remote);
    }
    if (!remote.remoteTaskId) return this.askForResult(task, session, NO_TASK_GIVEN, remote);
    if (snapshot.status === "working") return this.patch(task, { ...remote, state: "working" });

    const question = snapshot.statusText || "The agent asked for more information but did not say what.";
    return this.waitForPerson(task, session, "reply", {
      ...remote,
      exchange: [...task.exchange, this.entry("agent", question)],
    });
  }

  private async complete(
    task: AgentTask,
    session: Session,
    snapshot: RemoteAgentSnapshot,
    remote: AgentTaskPatch,
  ): Promise<Result<unknown>> {
    const mapped = mapAgentAnswer(task.request.outputFields, snapshot.answer);
    const answered: AgentTaskPatch = {
      ...remote,
      exchange: [...task.exchange, this.entry("agent", agentAnswerText(snapshot.answer).slice(0, MAX_AGENT_ANSWER_CHARS))],
    };
    if (mapped.problems.length > 0) {
      return this.askForResult(
        task,
        session,
        `The answer could not be used as it is. ${mapped.problems.join(" ")}`,
        answered,
      );
    }

    const recorded = await recordAgentResult(this.dependencies.unitOfWork, {
      task,
      from: [task.state],
      values: mapped.values,
      suppliedBy: {
        kind: "agent",
        agentId: task.agentId,
        agentName: task.agentName,
        classification: task.agentClassification,
        taskId: remote.remoteTaskId ?? null,
      },
      message: `${task.agentName} finished this task.`,
      patch: answered,
      now: this.dependencies.now(),
    });
    if (recorded.error) return recorded;
    this.dependencies.onChanged(task.sessionId);
    return this.dependencies.continueRun(task.sessionId);
  }

  // The result is stored but the run may not have moved past the step, because a
  // turn held the session or the process stopped in between.
  private async moveOn(task: AgentTask, session: Session): Promise<Result<unknown>> {
    const isStillHere =
      session.status === "active" &&
      session.currentNodeId === task.nodeId &&
      session.awaitingConfirmationNodeId !== task.nodeId;
    if (!isStillHere) return this.patch(task, { consumedAt: this.dependencies.now() });
    const continued = await this.dependencies.continueRun(task.sessionId);
    if (!continued.error) this.dependencies.onChanged(task.sessionId);
    const released = await this.patch(task, {});
    return continued.error ? continued : released;
  }

  // The session was cancelled, finished or rewound while the agent worked.
  private async abandon(task: AgentTask, session: Session): Promise<Result<unknown>> {
    const found = await findCallableAgent(this.dependencies.agentLookup, task.agentId);
    if (found.data?.agent) await this.cancelRemote(task, found.data.agent);
    const stopped = await this.patch(task, {
      state: "stopped",
      finishedAt: this.dependencies.now(),
      awaitingUserId: null,
      waitingSince: null,
    });
    if (stopped.error || !session.pendingExecutions[task.correlationId]) return stopped;
    return clearPendingExecution(this.dependencies.sessions, task.sessionId, task.correlationId);
  }

  private async askForResult(
    task: AgentTask,
    session: Session,
    reason: string,
    patch: AgentTaskPatch = {},
  ): Promise<Result<unknown>> {
    return this.waitForPerson(task, session, "result", { ...patch, failureReason: reason });
  }

  private async waitForPerson(
    task: AgentTask,
    session: Session,
    need: AgentTaskNeed,
    patch: AgentTaskPatch,
  ): Promise<Result<unknown>> {
    const waiting = await askPerson(this.dependencies, { task, session, need, patch });
    if (waiting.data) this.dependencies.onChanged(task.sessionId);
    return waiting;
  }

  // Every change also ends this worker's lease. Conditional on the state the task
  // was worked from, so a person who acted meanwhile is never overwritten.
  private async patch(task: AgentTask, patch: AgentTaskPatch): Promise<Result<AgentTask | null>> {
    const from: AgentTaskState[] = [task.state];
    const updated = await this.dependencies.agentTasks.transition(task.id, from, { ...patch, claimedAt: null });
    if (updated.data && patch.state && patch.state !== task.state) this.dependencies.onChanged(task.sessionId);
    return updated;
  }

  // Best-effort: Wayfinder has already stopped waiting, whatever the agent says.
  private async cancelRemote(task: AgentTask, agent: RemoteAgent): Promise<void> {
    if (!task.remoteTaskId) return;
    const cancelled = await this.dependencies.client.cancelTask(agent, task.remoteTaskId);
    if (cancelled.error) this.warn(task, "The agent did not accept a request to cancel.", cancelled.error.message);
  }

  private entry(from: "wayfinder" | "agent", text: string): AgentExchangeEntry {
    return { at: this.dependencies.now().toISOString(), from, userId: null, text };
  }

  private warn(task: AgentTask, message: string, reason?: string): void {
    this.dependencies.logger.warn(message, { agentTaskId: task.id, sessionId: task.sessionId, reason });
  }
}
