import {
  AdvanceAgentTasks,
  ApproveAgentRequest,
  ConfirmAgentResult,
  ContinueWithoutResult,
  DeclineAgentRequest,
  DeleteRemoteAgent,
  DraftAgentResult,
  IsFeatureEnabled,
  ListRemoteAgents,
  RegisterRemoteAgent,
  ReplyToAgent,
  RetryAgentTask,
  SetRemoteAgentStatus,
  StartAgentTask,
  StopAgentTask,
  TestRemoteAgent,
  UpdateRemoteAgent,
  type AdvanceAgentTasksDependencies,
  type AgentLookup,
  type SessionGraphDependencies,
} from "@wayfinder/application";
import {
  A2aAgentClient,
  AuditingAgentClient,
  DrizzleAgentTaskRepository,
  DrizzleRemoteAgentRepository,
  DrizzleRemoteAgentSecretStore,
  type createDatabase,
  type SettingsEncryptionService,
} from "@wayfinder/adapters";
import type {
  IAuditLogger,
  IFeatureFlagRepository,
  ILanguageModel,
  ILogger,
  IReportingLineResolver,
  ISessionRepository,
  ISessionStepOutputRepository,
  IUnitOfWork,
} from "@wayfinder/domain";

export interface AgentDependencies {
  db: ReturnType<typeof createDatabase>;
  encryption: SettingsEncryptionService;
  featureFlags: IFeatureFlagRepository;
  unitOfWork: IUnitOfWork;
  languageModel: ILanguageModel;
  sessions: ISessionRepository;
  sessionStepOutputs: ISessionStepOutputRepository;
  graph: SessionGraphDependencies;
  reportingLines: IReportingLineResolver;
  incidents: AdvanceAgentTasksDependencies["incidents"];
  auditLogger: IAuditLogger;
  logger: ILogger;
}

// Agents another team runs, reached over A2A (ADR-071). Every message goes through
// the auditing client, so none is sent unrecorded. `buildAdvanceAgentTasks` is left
// to lib/automation, because moving a run on needs the run driver.
export const buildAgents = (deps: AgentDependencies) => {
  const remoteAgents = new DrizzleRemoteAgentRepository(deps.db, deps.encryption);
  const secrets = new DrizzleRemoteAgentSecretStore(deps.db, deps.encryption);
  const isFeatureEnabled = new IsFeatureEnabled(deps.featureFlags);
  const agentLookup: AgentLookup = {
    agents: remoteAgents,
    isAgentUseEnabled: () => isFeatureEnabled.execute("a2a_agents"),
  };
  const agentTasks = new DrizzleAgentTaskRepository(deps.db);
  const client = new AuditingAgentClient(new A2aAgentClient(secrets), deps.auditLogger, deps.logger);
  const clock = { newId: () => globalThis.crypto.randomUUID(), now: () => new Date() };
  const person = { agentTasks, sessions: deps.sessions, auditLogger: deps.auditLogger, now: clock.now };

  return {
    startAgentTask: new StartAgentTask({
      unitOfWork: deps.unitOfWork,
      agentLookup,
      agentTasks,
      sessionStepOutputs: deps.sessionStepOutputs,
      languageModel: deps.languageModel,
      ...clock,
    }),
    services: {
      agentLookup,
      buildAdvanceAgentTasks: (run: Pick<AdvanceAgentTasksDependencies, "continueRun" | "onChanged">) =>
        new AdvanceAgentTasks({
          agentTasks,
          agentLookup,
          client,
          sessions: deps.sessions,
          unitOfWork: deps.unitOfWork,
          graph: deps.graph,
          reportingLines: deps.reportingLines,
          incidents: deps.incidents,
          logger: deps.logger,
          ...clock,
          ...run,
        }),
    },
    repos: { remoteAgents, agentTasks },
    useCases: {
      registerRemoteAgent: new RegisterRemoteAgent(remoteAgents, secrets),
      updateRemoteAgent: new UpdateRemoteAgent(remoteAgents, secrets),
      listRemoteAgents: new ListRemoteAgents(remoteAgents),
      setRemoteAgentStatus: new SetRemoteAgentStatus(remoteAgents),
      deleteRemoteAgent: new DeleteRemoteAgent(remoteAgents),
      testRemoteAgent: new TestRemoteAgent(remoteAgents, client),
      approveAgentRequest: new ApproveAgentRequest(person),
      declineAgentRequest: new DeclineAgentRequest({
        ...person,
        graph: deps.graph,
        reportingLines: deps.reportingLines,
        incidents: deps.incidents,
      }),
      continueWithoutAgentResult: new ContinueWithoutResult({
        ...person,
        graph: deps.graph,
        unitOfWork: deps.unitOfWork,
      }),
      replyToAgent: new ReplyToAgent(person),
      draftAgentResult: new DraftAgentResult({ ...person, languageModel: deps.languageModel }),
      confirmAgentResult: new ConfirmAgentResult({ ...person, unitOfWork: deps.unitOfWork }),
      retryAgentTask: new RetryAgentTask({
        ...person,
        agentLookup,
        client,
        graph: deps.graph,
        unitOfWork: deps.unitOfWork,
        newId: clock.newId,
      }),
      stopAgentTask: new StopAgentTask(person),
    },
  };
};
