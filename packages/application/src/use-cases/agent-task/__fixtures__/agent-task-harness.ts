import {
  ok,
  type AiTaskNodeConfig,
  type FlowNode,
  type IRemoteAgentClient,
  type RemoteAgent,
  type RemoteAgentMessage,
  type RemoteAgentSnapshot,
  type Result,
  type Session,
} from "@wayfinder/domain";
import {
  FakeUnitOfWork,
  InMemoryApprovals,
  InMemoryMessages,
  InMemorySessions,
  InMemoryStepOutputs,
  RecordingAuditLogger,
  session as buildSession,
  StubLanguageModel,
  StubResolver,
} from "../../approvals/__fixtures__/approval-doubles";
import type { UnattendedIncident } from "../../notifications/notify-unattended-incident";
import { AdvanceAgentTasks } from "../advance-agent-tasks";
import { ApproveAgentRequest, DeclineAgentRequest } from "../approve-agent-request";
import { ContinueWithoutResult } from "../continue-without-result";
import { ConfirmAgentResult, DraftAgentResult } from "../enter-agent-result";
import { ReplyToAgent } from "../reply-to-agent";
import { RetryAgentTask } from "../retry-agent-task";
import { StartAgentTask } from "../start-agent-task";
import { StopAgentTask } from "../stop-agent-task";
import { InMemoryAgentTasks } from "./agent-task-doubles";

export const agentTaskConfig = (overrides: Partial<AiTaskNodeConfig> = {}): AiTaskNodeConfig => ({
  instruction: "Score the fraud risk.",
  inputMode: "selected",
  inputFields: [
    { key: "customer", label: "Customer", type: "text", optional: false } as never,
    { key: "amount", label: "Amount", type: "text", optional: false } as never,
  ],
  inputFieldValues: {
    customer: { kind: "trigger_input", inputKey: "customer" },
    amount: { kind: "literal", value: "5000" },
  },
  structuredFields: [
    { key: "score", label: "Score", type: "text", optional: false } as never,
    { key: "note", label: "Note", type: "text", optional: true } as never,
  ],
  confidenceThreshold: 80,
  reviewer: { mode: "user", userId: "reviewer-1" },
  performer: { kind: "agent", agentId: "agent-1", timeLimitMinutes: 60 },
  ...overrides,
});

export const answering = (data: unknown): RemoteAgentSnapshot => ({
  status: "completed",
  taskId: "remote-1",
  contextId: "ctx-1",
  statusText: "",
  answer: [{ kind: "data", data, source: "artifact" }],
});

export const reporting = (status: RemoteAgentSnapshot["status"], statusText = ""): RemoteAgentSnapshot => ({
  status,
  taskId: "remote-1",
  contextId: "ctx-1",
  statusText,
  answer: [],
});

// Everything an agent's step needs, over in-memory repositories: the test sets
// what the agent says next and moves the clock.
export const buildAgentTaskHarness = (sessionOverrides: Partial<Session> = {}, config = agentTaskConfig()) => {
  const clock = { now: new Date("2026-01-01T10:00:00Z") };
  const node = {
    id: "node-ai",
    flowId: "flow-1",
    type: "ai_task",
    name: "Score fraud risk",
    config,
  } as unknown as FlowNode;

  const sessions = new InMemorySessions();
  sessions.add(
    buildSession({
      id: "session-1",
      userId: "owner-1",
      currentNodeId: "node-ai",
      triggerPayload: { inputs: { customer: "Acme" }, raw: null },
      ...sessionOverrides,
    }),
  );
  const agentTasks = new InMemoryAgentTasks();
  const messages = new InMemoryMessages();
  const stepOutputs = new InMemoryStepOutputs();
  const auditLogger = new RecordingAuditLogger();
  const unitOfWork = new FakeUnitOfWork({
    sessions,
    agentTasks,
    sessionMessages: messages,
    sessionStepOutputs: stepOutputs,
    approvals: new InMemoryApprovals(),
  });

  const agent = {
    current: {
      id: "agent-1",
      label: "Fraud check",
      classification: "internal",
      status: "active",
    } as RemoteAgent | null,
  };
  const agents = { findById: async () => ok(agent.current) };
  const agentUse: { enabled: Result<boolean> } = { enabled: ok(true) };
  const agentLookup = { agents, isAgentUseEnabled: async () => agentUse.enabled };
  const sent: RemoteAgentMessage[] = [];
  const cancelled: string[] = [];
  const polled: string[] = [];
  const replies: Array<Result<RemoteAgentSnapshot>> = [];
  const next = (): Result<RemoteAgentSnapshot> => replies.shift() ?? ok(reporting("working"));
  const client: IRemoteAgentClient = {
    describe: async () => ok({ name: "", description: "", skills: [] }),
    sendMessage: async (_agent, message) => {
      sent.push(message);
      return next();
    },
    getTask: async (_agent, taskId) => {
      polled.push(taskId);
      return next();
    },
    cancelTask: async (_agent, taskId) => {
      cancelled.push(taskId);
      return ok(undefined);
    },
  };

  const incidents: UnattendedIncident[] = [];
  const continued: string[] = [];
  const changed: string[] = [];
  let sequence = 0;
  const newId = () => `id-${(sequence += 1)}`;
  const now = () => clock.now;
  const graph = {
    flowVersions: { getById: async () => ok(null) },
    flowNodes: { listByFlow: async () => ok([node]) },
    flowEdges: { listByFlow: async () => ok([]) },
  };
  const modelReply: Record<string, string> = {};
  const languageModel = new StubLanguageModel(modelReply);
  const reportingLines = new StubResolver({ unresolved: true } as never);
  const person = { agentTasks, sessions, auditLogger, now };
  const incidentNotifier = {
    execute: async (incident: UnattendedIncident) => {
      incidents.push(incident);
      return ok(null);
    },
  };

  const useCases = {
    start: new StartAgentTask({
      unitOfWork,
      agentLookup,
      agentTasks,
      sessionStepOutputs: stepOutputs,
      languageModel,
      newId,
      now,
    }),
    advance: new AdvanceAgentTasks({
      agentTasks,
      agentLookup,
      client,
      sessions,
      unitOfWork,
      graph,
      reportingLines,
      incidents: incidentNotifier,
      continueRun: async (sessionId) => {
        continued.push(sessionId);
        return ok(undefined);
      },
      onChanged: (sessionId) => void changed.push(sessionId),
      logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as never,
      newId,
      now,
    }),
    approve: new ApproveAgentRequest(person),
    decline: new DeclineAgentRequest({ ...person, graph, reportingLines, incidents: incidentNotifier }),
    continueWithout: new ContinueWithoutResult({ ...person, unitOfWork, graph }),
    reply: new ReplyToAgent(person),
    draft: new DraftAgentResult({ ...person, languageModel }),
    confirm: new ConfirmAgentResult({ ...person, unitOfWork }),
    retry: new RetryAgentTask({ ...person, agentLookup, client, graph, unitOfWork, newId }),
    stop: new StopAgentTask(person),
  };

  const start = () =>
    useCases.start.execute({
      session: sessions.rows.get("session-1")!,
      flow: { id: "flow-1", contextDocs: [] } as never,
      node,
      messages: [],
      config,
      performer: config.performer as never,
    });
  const markExternal = () => {
    agent.current = { ...agent.current!, classification: "external" };
  };
  const latest = () => [...agentTasks.rows.values()].at(-1)!;
  // Starts the step and has the agent reply once.
  const reach = async (first: Result<RemoteAgentSnapshot>) => {
    replies.push(first);
    await start();
    await useCases.advance.execute();
    return latest();
  };

  return {
    ...useCases,
    startStep: start,
    reach,
    latest,
    clock,
    session: () => sessions.rows.get("session-1")!,
    updateSession: (patch: Partial<Session>) => sessions.add({ ...sessions.rows.get("session-1")!, ...patch }),
    agent,
    markExternal,
    agentUse,
    agentTasks,
    messages,
    stepOutputs,
    auditLogger,
    unitOfWork,
    sent,
    polled,
    cancelled,
    replies,
    incidents,
    continued,
    changed,
    modelReply,
  };
};
