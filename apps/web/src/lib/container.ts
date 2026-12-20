import {
  AddContextDoc,
  AdvanceScheduledNode,
  AddSessionUpload,
  AssignUserRole,
  DeleteAllErrors,
  CreateFlow,
  CreateFlowEdge,
  CreateFlowNode,
  CreateGroup,
  UpdateGroup,
  DeleteGroup,
  ListGroups,
  ListManageableGroups,
  ListGroupMembers,
  AddGroupMember,
  SetGroupMemberRole,
  SetFlowEdgeBranchRule,
  RemoveGroupMember,
  ResolveGroupAuthorization,
  CreateUser,
  DeleteFlow,
  DeleteFlowEdge,
  DeleteFlowNode,
  DeleteUser,
  ResetUserPassword,
  EvaluateStepReadiness,
  CreateBudget,
  UpdateBudget,
  DeleteBudget,
  ListBudgets,
  GetGovernanceDashboard,
  GetUserUsage,
  GetUsageLimitsEnabled,
  SetUsageLimitsEnabled,
  FailJob,
  GetEffectivePermissions,
  GetFeatureFlag,
  GetFlowCanvas,
  GetFlowDeepDive,
  GetFlowVersion,
  GetValueDashboard,
  GetSession,
  GetSessionForTurn,
  GetUsageSummary,
  GrantFlowOwner,
  IsFeatureEnabled,
  IsFeatureEnabledForUser,
  ListAllSessions,
  ListAllSessionsPage,
  ListErrors,
  ListFeatureFlags,
  ListFlows,
  ListFlowsForUser,
  ListFlowVersions,
  ListJobs,
  ListRoles,
  CreateRole,
  RenameRole,
  DeleteRole,
  ListScheduleRuns,
  ListSessions,
  ListSessionsPage,
  ListUsers,
  ListUsersForRole,
  LogAuditEvent,
  LogError,
  NotifyOnFlowShared,
  NotifyOnSessionComplete,
  ConfirmStepAdvance,
  RecordManualEstimate,
  NotifyOnStepComplete,
  OverrideBranch,
  RewindToFork,
  PublishFlowVersion,
  RestoreFlowVersion,
  SyncFlowDraft,
  PingJob,
  RegisterJob,
  ReindexAllDocuments,
  RemoveContextDoc,
  RemoveSessionUpload,
  RemoveUserRole,
  ResolveSessionAccess,
  RevokeSessionParticipant,
  RetrieveDocumentChunks,
  SubmitAnswerFeedback,
  ListAnswerFeedback,
  TriageAnswerFeedback,
  ListCuratedChunks,
  SearchKnowledge,
  EditChunk,
  SetChunkStatus,
  TagChunks,
  RevertChunk,
  ListChunkVersions,
  ApplyAutoNodeResult,
  RunAutoNode,
  RunTurn,
  TurnLease,
  ScheduleNodeEvent,
  SendMessage,
  SetFeatureFlagRoles,
  SetWelcomeTourCompleted,
  StartSession,
  TrackUsage,
  UpdateErrorStatus,
  UpdateFlow,
  UpdateFlowNode,
  UpdateFlowNodePosition,
  UpdateRolePermissions,
  UpdateUser,
  UpsertFeatureFlag,
} from "@wayfinder/application";
import { buildApprovalNotifiers } from "./container-approval-notifiers";
import { buildFlowTestUseCases } from "./container-flow-test-use-cases";
import { buildApprovalUseCases } from "./container-approval-use-cases";
import { buildDocumentUseCases } from "./container-document-use-cases";
import { buildPresentationUseCases } from "./container-presentation";
import { buildOnboarding } from "./container-onboarding";
import {
  DocxGenerator,
  XlsxGenerator,
  DocumentGeneratorRouter,
  DocumentExtractorService,
  DocumentIndexingService,
  DrizzleApprovalRepository,
  DrizzleAuditLogger,
  DrizzleAuditQueryRepository,
  DrizzleLegalHoldRepository,
  HttpSiemForwarder,
  DrizzleContextDocContentRepository,
  DrizzleConversationRepository,
  DrizzleDocumentChunksRepository,
  DrizzleChunkCurationRepository,
  DrizzleAnswerFeedbackRepository,
  DrizzleHybridRetriever,
  DrizzleErrorLogRepository,
  DrizzleErrorLogger,
  DrizzleFeatureFlagRepository,
  DrizzleFeatureFlagRoleRepository,
  DrizzleFlowEdgeRepository,
  DrizzleFlowNodeRepository,
  DrizzleFlowRepository,
  DrizzleFlowVersionRepository,
  CachedFlowVersionRepository,
  DrizzleHrDatasetRepository,
  DrizzleJobRepository,
  DrizzleNotificationLogRepository,
  DrizzleReindexSourceRepository,
  DrizzleRoleRepository,
  DrizzleGroupRepository,
  DrizzleOrganisationRepository,
  DrizzleSessionMessageRepository,
  DrizzleDocumentGenerationJobQueue,
  DrizzleSessionParticipantRepository,
  DrizzleSessionUploadRepository,
  DrizzleSessionStepOutputRepository,
  DrizzleFlowTestFixtureRepository,
  AiSeedProposer,
  DrizzleScheduleRepository,
  DrizzleScheduleRunRepository,
  DrizzleAnalyticsRepository,
  DrizzleBudgetRepository,
  DrizzleSessionRepository,
  DrizzleSystemSettingsRepository,
  DrizzleUnitOfWork,
  InMemoryRateLimiter,
  EncryptedSystemSettingsRepository,
  SettingsEncryptionService,
  createSettingsEncryptionKey,
  DrizzleUsageRepository,
  DrizzleUserRepository,
  DrizzleUserRoleRepository,
  CompositeConnectivityTester,
  FlowSessionGraph,
  LangGraphAgentRunner,
  LanguageModelAdapter,
  LlmCallGovernor,
  S3ObjectStorageAdapter,
  N8nHttpWorkflowDirectory,
  NodemailerEmailSender,
  PinoLogger,
  PkiCertAdapter,
  QuotaEnforcer,
  RuntimeConfigStore,
  createCredentialAccountProbe,
  SystemClock,
  sha256Hex,
  TtlCache,
  createDatabase,
  createNodeExecutors,
  createPostgresSessionEventBus,
  seedAdmin,
  seedRoles,
  withOptionalLangfuse,
  withQuotaEnforcement,
  withUsageTracking,
  type AuthMethod,
} from "@wayfinder/adapters";
import type { FlowVersion } from "@wayfinder/domain";
import { buildFlowMemory, retentionEnvFallback } from "./container-flow-memory";
import { buildSkillsAndMcp } from "./container-skills-mcp";
import { buildFlowPortability } from "./container-flow-portability";
import { buildSessionAuth } from "./container-session-auth";
import { buildAutomation } from "./container-automation";
import { buildCertificateSigning, buildSigning } from "./container-signing";
import { buildExtractionModule } from "./container-extraction";
import { buildLookupSources } from "./container-lookup-sources";
import { buildPeopleDirectory } from "./container-people-directory";
import { entraEnvCredentials, m365EnvCredentials } from "./container-app-registrations";
import { buildSmtpEnvConfig } from "./container-smtp";
import { createCachedPermissionResolver } from "./cached-permission-resolver";
import {
  resolveAuthMethod,
  buildAuthRuntime,
  resolvePkiEnv,
  warnOnLegacyAuthMethodContradiction,
  warnOnRejectedProxyEntries,
} from "./container-auth";
import {
  createCachedAdminSettings,
  type ResolvedAdminSettings,
} from "./cached-admin-settings";
import { serverEnv } from "./env";
import { getScriptedLanguageModel } from "./scripted-llm";
import { buildEmbeddings } from "./container-embeddings";

const globalForContainer = globalThis as typeof globalThis & {
  _wayfinder_container: ReturnType<typeof build> | undefined;
};

const build = () => {
  const env = serverEnv();
  const db = createDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
  const logger = new PinoLogger(env.NODE_ENV !== "production");

  const { permissionCache, sessionRevocations, resolveCachedSession, revokeSessionsForUser } =
    buildSessionAuth({
      db,
      cacheTtlMs: env.AUTH_CACHE_TTL_MS,
      cacheMaxEntries: env.AUTH_CACHE_MAX_ENTRIES,
      getAuthConfig: () => runtimeConfig.getAuthConfig(),
      authSecret: env.BETTER_AUTH_SECRET,
    });

  const users = new DrizzleUserRepository(db);
  const conversations = new DrizzleConversationRepository(db);
  const errorLogs = new DrizzleErrorLogRepository(db);
  const errorLogger = new DrizzleErrorLogger(errorLogs);
  // The SIEM config thunk resolves lazily against runtimeConfig (defined below);
  // forward() only runs after the container is fully wired.
  const siemForwarder = new HttpSiemForwarder(() => runtimeConfig.getSiemConfig(), logger);
  const auditLogger = new DrizzleAuditLogger(db, siemForwarder, logger);
  const auditQuery = new DrizzleAuditQueryRepository(db);
  const legalHolds = new DrizzleLegalHoldRepository(db);
  const featureFlags = new DrizzleFeatureFlagRepository(db);
  const featureFlagRoles = new DrizzleFeatureFlagRoleRepository(db);
  const roles = new DrizzleRoleRepository(db);
  const userRoles = new DrizzleUserRoleRepository(db);
  const groups = new DrizzleGroupRepository(db);
  const organisations = new DrizzleOrganisationRepository(db);
  const usageRepo = new DrizzleUsageRepository(db);
  const budgets = new DrizzleBudgetRepository(db);
  const jobRepo = new DrizzleJobRepository(db);
  const flows = new DrizzleFlowRepository(db);
  const flowNodes = new DrizzleFlowNodeRepository(db);
  const flowEdges = new DrizzleFlowEdgeRepository(db);
  // Published versions are immutable snapshots, so cache getById per version id
  // (scaling wall #4) — the runner re-reads the pinned snapshot every turn/poll.
  const flowVersions = new CachedFlowVersionRepository(
    new DrizzleFlowVersionRepository(db),
    new TtlCache<FlowVersion>({ ttlMs: env.FLOW_VERSION_CACHE_TTL_MS, maxEntries: 256 }),
  );
  const sessions = new DrizzleSessionRepository(db);
  const unitOfWork = new DrizzleUnitOfWork(db);
  const sessionParticipants = new DrizzleSessionParticipantRepository(db);
  const sessionMessages = new DrizzleSessionMessageRepository(db);
  const sessionUploads = new DrizzleSessionUploadRepository(db);
  const sessionStepOutputs = new DrizzleSessionStepOutputRepository(db);
  const flowTestFixtures = new DrizzleFlowTestFixtureRepository(db);
  // Real-time transport replacing the 2 s/3 s polls (scaling wall #2). Backed by
  // Postgres LISTEN/NOTIFY on its own direct connection so it stays correct
  // across instances without adding a new service.
  const sessionEvents = createPostgresSessionEventBus(env.DATABASE_LISTEN_URL ?? env.DATABASE_URL);
  const schedules = new DrizzleScheduleRepository(db);
  const scheduleRuns = new DrizzleScheduleRunRepository(db);
  const clock = new SystemClock();
  // Per-instance rate limiters (group F): auth POST keyed by IP, chat stream POST
  // keyed by user id. Same in-process pattern as the auth cache — promoted to a
  // shared store when instance count > 1 (scaling-new-infrastructure phase doc).
  const authRateLimiter = new InMemoryRateLimiter(
    { capacity: env.AUTH_RATE_LIMIT_BURST, refillPerSecond: env.AUTH_RATE_LIMIT_REFILL_PER_SEC },
    env.RATE_LIMIT_MAX_KEYS,
    clock,
  );
  const chatRateLimiter = new InMemoryRateLimiter(
    { capacity: env.CHAT_RATE_LIMIT_BURST, refillPerSecond: env.CHAT_RATE_LIMIT_REFILL_PER_SEC },
    env.RATE_LIMIT_MAX_KEYS,
    clock,
  );
  const analyticsRepo = new DrizzleAnalyticsRepository(db);
  const settingsEncryption = new SettingsEncryptionService(
    createSettingsEncryptionKey(env.SETTINGS_ENCRYPTION_KEY),
  );
  const systemSettings = new EncryptedSystemSettingsRepository(
    new DrizzleSystemSettingsRepository(db),
    settingsEncryption,
  );

  const bedrockEnvCredentials =
    env.AWS_BEDROCK_REGION && env.AWS_BEDROCK_ACCESS_KEY_ID && env.AWS_BEDROCK_SECRET_ACCESS_KEY
      ? {
          region: env.AWS_BEDROCK_REGION,
          accessKeyId: env.AWS_BEDROCK_ACCESS_KEY_ID,
          secretAccessKey: env.AWS_BEDROCK_SECRET_ACCESS_KEY,
        }
      : null;

  const pkiEnv = resolvePkiEnv(env);

  const runtimeConfig = new RuntimeConfigStore(systemSettings, {
    provider: env.AI_DEFAULT_PROVIDER,
    apiKeys: {
      anthropic: env.ANTHROPIC_API_KEY ?? null,
      openai: env.OPENAI_API_KEY ?? null,
      mistral: env.MISTRAL_API_KEY ?? null,
      bedrock: bedrockEnvCredentials,
    },
    storage: {
      endpoint: env.MINIO_ENDPOINT,
      port: env.MINIO_PORT,
      useSSL: env.MINIO_USE_SSL,
      accessKey: env.MINIO_ACCESS_KEY,
      secretKey: env.MINIO_SECRET_KEY,
      bucket: env.MINIO_BUCKET,
      region: env.MINIO_REGION,
      pathStyle: env.MINIO_PATH_STYLE,
    },
    embeddingsProvider: env.EMBEDDINGS_PROVIDER,
    entra: entraEnvCredentials(env),
    m365: m365EnvCredentials(env),
    // Booleans only — the addresses stay out of config resolution entirely.
    pki: pkiEnv.envDefaults,
  });

  warnOnLegacyAuthMethodContradiction(runtimeConfig, logger, pkiEnv.authMethodNamesPki);
  warnOnRejectedProxyEntries(logger, pkiEnv.rejectedProxyEntries);

  // Near-static admin settings cache (scaling wall #4): the chat stream route
  // reads org name, global instructions, and upload config every turn; front
  // them with the same TtlCache shape as the auth caches so a turn no longer
  // pays three settings reads.
  const adminSettingsCache = new TtlCache<ResolvedAdminSettings>({
    ttlMs: env.ADMIN_SETTINGS_CACHE_TTL_MS,
    maxEntries: 1,
  });
  const adminSettings = createCachedAdminSettings(
    {
      getSystemSetting: async (key) => {
        const result = await systemSettings.get(key);
        return result.error ? null : (result.data ?? null);
      },
      getSessionUploadConfig: () => runtimeConfig.getSessionUploadConfig(),
    },
    adminSettingsCache,
  );

  // Shared per-instance provider-call governor (scaling wall #5): bounds
  // concurrent in-flight LLM calls and retries rate limits / transient failures.
  // The same instance governs both the port (LanguageModelAdapter) and the chat
  // stream route's direct SDK calls, so one budget covers every provider request.
  const llmGovernor = new LlmCallGovernor({
    maxConcurrent: env.LLM_MAX_CONCURRENCY,
    maxAttempts: env.LLM_MAX_ATTEMPTS,
  });
  // The E2E suite's AI mock is a browser route intercept, which cannot reach
  // the calls made here on the server — so specs asserting on turn, branching
  // and document-gate behaviour had nothing to control. Under TEST_AUTH_BYPASS
  // the provider is replaced by a scripted stand-in that the test-only
  // /api/test/ai-script route drives per session. It is swapped in at the base,
  // inside the decorator chain below, so quota enforcement and usage tracking
  // stay under test rather than being bypassed along with the provider.
  const baseLlm =
    getScriptedLanguageModel() ??
    new LanguageModelAdapter(env.AI_DEFAULT_PROVIDER, runtimeConfig, llmGovernor, errorLogger);
  // Decorator order (ADR-026 §3): quota enforcement is outermost so it blocks
  // before the inner usage-tracking + provider call runs. The same enforcer is
  // shared with the chat stream route, which calls the SDK outside the port.
  const quotaEnforcer = new QuotaEnforcer(
    budgets,
    usageRepo,
    auditLogger,
    userRoles,
    async () => (await runtimeConfig.getUsageLimitsConfig()).enabled,
  );
  const llm = withOptionalLangfuse(
    withQuotaEnforcement(withUsageTracking(baseLlm, usageRepo), quotaEnforcer),
    env,
  );
  const seedProposer = new AiSeedProposer(llm);
  const agent = new LangGraphAgentRunner(llm);
  const sessionAgent = new FlowSessionGraph();
  const docxGenerator = new DocxGenerator();
  // Template gen/extraction routes docx vs xlsx by the file's bytes (ADR-039);
  // context-doc extraction stays on docx (context docs are never xlsx templates).
  const documentGenerator = new DocumentGeneratorRouter(docxGenerator, new XlsxGenerator());
  const documentExtractor = new DocumentExtractorService(docxGenerator);
  const nodeExecutors = createNodeExecutors(llm, env.N8N_WEBHOOK_SECRET);
  const n8nWorkflowDirectory = new N8nHttpWorkflowDirectory(() => runtimeConfig.getN8nConfig());
  const smtpEnvConfig = buildSmtpEnvConfig(env);
  const emailSender = new NodemailerEmailSender(systemSettings, smtpEnvConfig);
  const notificationLog = new DrizzleNotificationLogRepository(db);
  // Admins toggle per-trigger notifications at runtime (no restart): read the
  // prefs setting at send time. Triggers without an admin switch stay on.
  const isTriggerEnabled = async (trigger: string): Promise<boolean> => {
    if (trigger !== "session_complete" && trigger !== "flow_shared") return true;
    // Keyed by NOTIFICATION_PREFS_SETTING_KEY (apps don't import domain directly).
    const result = await systemSettings.get("notification_prefs");
    if (result.error || !result.data) return true;
    try {
      const prefs = JSON.parse(result.data.value) as Partial<{
        sessionComplete: boolean;
        flowShared: boolean;
      }>;
      return trigger === "session_complete" ? prefs.sessionComplete !== false : prefs.flowShared !== false;
    } catch {
      return true;
    }
  };
  const notificationConfig = {
    enabled: env.NOTIFICATIONS_ENABLED,
    baseUrl: env.BETTER_AUTH_URL,
    isTriggerEnabled,
  };
  const notifyOnSessionComplete = new NotifyOnSessionComplete(
    notificationLog,
    emailSender,
    users,
    flows,
    auditLogger,
    notificationConfig,
  );
  const notifyOnStepComplete = new NotifyOnStepComplete(
    notificationLog,
    emailSender,
    users,
    flows,
    flowNodes,
    sessionMessages,
    auditLogger,
    notificationConfig,
  );
  const notifyOnFlowShared = new NotifyOnFlowShared(
    notificationLog,
    emailSender,
    users,
    auditLogger,
    notificationConfig,
  );
  const {
    notifyOnApprovalRequested,
    notifyOnApprovalDecided,
    notifyOnApprovalWithdrawn,
    notifyOnApprovalReassigned,
  } =
    buildApprovalNotifiers({
      notificationLog,
      emailSender,
      users,
      flows,
      auditLogger,
      notificationConfig,
    });

  const approvals = new DrizzleApprovalRepository(db);
  const hrDatasets = new DrizzleHrDatasetRepository(db);
  const skillsAndMcp = buildSkillsAndMcp({
    db,
    usageRepo,
    quotaEnforcer,
    sessions,
    languageModel: llm,
    sessionStepOutputs,
    encryption: settingsEncryption,
    auditLogger,
    logger,
  });
  const { graphClient, graphPeopleDirectory, hrPeopleDirectory, userPeopleDirectory, reportingLineResolver, useCases: peopleUseCases } =
    buildPeopleDirectory({ env, hrDatasets, users, runtimeConfig, languageModel: llm });
  const lookupSources = buildLookupSources({
    db,
    peopleDirectories: [userPeopleDirectory, graphPeopleDirectory, hrPeopleDirectory],
    allowLocalhost: env.NODE_ENV !== "production",
    encryption: settingsEncryption,
    languageModel: llm,
  });
  const objectStorage = new S3ObjectStorageAdapter(runtimeConfig);
  const extraction = buildExtractionModule({
    db,
    flows,
    flowVersions,
    languageModel: llm,
    documentExtractor,
    documentGenerator,
    objectStorage,
    auditLogger,
    resolveCostCeilingUsd: async () =>
      (await runtimeConfig.getExtractionConfig()).perRunCostCeilingUsd,
    resolvePromptBudget: () => runtimeConfig.resolveExtractionPromptBudget(),
  });
  const contextDocContent = new DrizzleContextDocContentRepository(db);
  const documentChunks = new DrizzleDocumentChunksRepository(db);
  const chunkCuration = new DrizzleChunkCurationRepository(db);
  const answerFeedback = new DrizzleAnswerFeedbackRepository(db);
  // Flow memory and the retention settings governing its evidence (ADR-057).
  const flowMemory = buildFlowMemory({ db, flows, analytics: analyticsRepo, answerFeedback, auditLogger, systemSettings });
  const hybridRetriever = new DrizzleHybridRetriever(db);
  const embeddings = buildEmbeddings({ env, runtimeConfig, documentChunks, logger });
  const documentIndexer = new DocumentIndexingService(embeddings, documentChunks);
  const reindexSource = new DrizzleReindexSourceRepository(db);
  const signing = buildSigning({ db, systemSettings, objectStorage, auditLogger, loadSignatureConfig: () => runtimeConfig.getSignatureConfig() });
  const connectivityTester = new CompositeConnectivityTester({
    signatureProbe: signing.signatureProbe,
    runtimeConfig,
    emailSender,
    graphClient,
    embeddingsProvider: embeddings,
    entraAuthority: env.ENTRA_AUTHORITY,
    credentialAccounts: createCredentialAccountProbe(db),
  });
  objectStorage.initialise().catch((error: unknown) => {
    logger.warn("MinIO initialisation failed — object storage unavailable until the server restarts", { error });
  });

  // Promote the seeded admin and seed the system roles once, post-migration.
  // Idempotent; both safely no-op on re-run and never overwrite admin edits.
  void (async () => {
    await seedAdmin(users, env.ADMIN_SEED_EMAIL);
    await seedRoles(roles, featureFlagRoles);
  })().catch((error: unknown) => {
    logger.warn("Role/admin seeding failed — will retry on next server start", { error });
  });

  const authMethod: AuthMethod = resolveAuthMethod(env.AUTH_METHOD);

  // Built unconditionally: configuration decides whether certificate sign-in
  // answers, not wiring, so an admin can turn it on with no redeploy.
  const pkiCertAdapter = new PkiCertAdapter(
    db,
    users,
    { trustedProxyIps: pkiEnv.trustedProxyIps },
    runtimeConfig,
    sessionRevocations,
  );

  const { getAuth, passwordResetter, sendPasswordResetEmail } = buildAuthRuntime({
    db,
    runtimeConfig,
    emailSender,
    authMethod,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    adminSeedEmail: env.ADMIN_SEED_EMAIL,
    entraAuthority: env.ENTRA_AUTHORITY,
    sessionRevocations,
  });

  const getEffectivePermissions = new GetEffectivePermissions(roles, userRoles);
  const resolveEffectivePermissions = createCachedPermissionResolver(
    (userId, isAdmin) => getEffectivePermissions.execute(userId, isAdmin),
    permissionCache,
  );

  // First-run bootstrap (ADR-041), factored out to keep this file under the
  // source-size ceiling. The admin creator delegates password hashing to Better
  // Auth and guards the singleton invariant transactionally.
  const onboarding = buildOnboarding({
    db,
    getAuth,
    systemSettings,
    auditLogger,
    clock,
    users,
    organisations,
    envSetupToken: env.SETUP_TOKEN ?? null,
    seedEmail: env.ADMIN_SEED_EMAIL ?? null,
  });

  // Shared, not constructed twice: the approval gate and the approver's context
  // must resolve the subject the same way or they drift apart (ADR-040 §2).
  const documentUseCases = buildDocumentUseCases({
    documentGenerator,
    objectStorage,
    languageModel: llm,
    sessionMessages,
    sessionStepOutputs,
    sessions,
    flowNodes,
    approvals,
    auditLogger,
    valueSetProvider: lookupSources.valueSetProvider,
  });
  const approvalUseCases = buildApprovalUseCases({
    unitOfWork,
    approvals,
    sessions,
    sessionParticipants,
    sessionMessages,
    sessionStepOutputs,
    flowNodes,
    flowEdges,
    users,
    auditLogger,
    languageModel: llm,
    documentGenerator,
    objectStorage,
    reportingLineResolver,
    embeddings,
    documentChunks,
    sha256Hex,
    clock,
    updateDocumentFields: documentUseCases.updateDocumentFields,
    updateStructuredStepOutput: documentUseCases.updateStructuredStepOutput,
    notifyOnApprovalRequested,
    notifyOnApprovalDecided,
    notifyOnApprovalWithdrawn,
    notifyOnApprovalReassigned,
    pdfRendering: signing.pdfRendering, decisionSigning: signing.decisionSigning,
  });

  const automation = buildAutomation({ db, secretCipher: settingsEncryption, languageModel: llm, sessions, sessionMessages, sessionStepOutputs, flows, flowNodes, flowEdges, flowVersions, approvals, confirmAndSend: approvalUseCases.confirmAndSend, reportingLineResolver, users, groups, objectStorage, emailSender, notificationLog, notificationConfig, auditLogger, loadAutomationConfig: () => runtimeConfig.getAutomationConfig() });

  return {
    env,
    db,
    getAuth,
    pkiCertAdapter,
    logger,
    objectStorage,
    runtimeConfig,
    retentionEnvFallback: retentionEnvFallback(),
    adminSettings,
    connectivityTester,
    resolveSession: resolveCachedSession,
    revokeUserSessions: revokeSessionsForUser,
    resolveEffectivePermissions,
    services: { llm, agent, sessionAgent, errorLogger, auditLogger, documentExtractor, documentIndexer, emailSender, n8nWorkflowDirectory, quotaEnforcer, llmGovernor, sessionEvents, authRateLimiter, chatRateLimiter, valueSetProvider: lookupSources.valueSetProvider, builtInEngines: signing.builtInEngines, ...skillsAndMcp.services, ...automation.services },
    repos: { users, conversations, errorLogs, featureFlags, featureFlagRoles, roles, userRoles, groups, organisations, usageRepo, budgets, jobRepo, flows, flowNodes, flowEdges, flowVersions, sessions, sessionParticipants, sessionMessages, sessionUploads, sessionStepOutputs, flowTestFixtures, schedules, scheduleRuns, systemSettings, contextDocContent, documentChunks, chunkCuration, answerFeedback, hybridRetriever, reindexSource, notificationLog, approvals, hrDatasets, auditQuery, legalHolds, extractionRuns: extraction.repository, extractionDrafts: extraction.draftRepository, lookupSources: lookupSources.repository, documentGenerationJobs: new DrizzleDocumentGenerationJobQueue(db), ...skillsAndMcp.repos, ...automation.repos },
    useCases: {
      ...documentUseCases,
      evaluateStepReadiness: new EvaluateStepReadiness(llm, documentGenerator, objectStorage),
      createUser: new CreateUser(users),
      updateUser: new UpdateUser(users, userRoles, roles),
      setWelcomeTourCompleted: new SetWelcomeTourCompleted(users),
      deleteUser: new DeleteUser(users, userRoles, roles),
      resetUserPassword: new ResetUserPassword(users, userRoles, roles, passwordResetter, auditLogger),
      sendPasswordResetEmail,
      listUsers: new ListUsers(users),
      logError: new LogError(errorLogger),
      listErrors: new ListErrors(errorLogs),
      updateErrorStatus: new UpdateErrorStatus(errorLogs),
      deleteAllErrors: new DeleteAllErrors(errorLogs),
      sendMessage: new SendMessage(llm, conversations),
      logAuditEvent: new LogAuditEvent(auditLogger),
      getFeatureFlag: new GetFeatureFlag(featureFlags),
      isFeatureEnabled: new IsFeatureEnabled(featureFlags),
      isFeatureEnabledForUser: new IsFeatureEnabledForUser(featureFlags, featureFlagRoles, userRoles),
      setFeatureFlagRoles: new SetFeatureFlagRoles(featureFlags, featureFlagRoles),
      upsertFeatureFlag: new UpsertFeatureFlag(featureFlags),
      listFeatureFlags: new ListFeatureFlags(featureFlags),
      listRoles: new ListRoles(roles),
      createRole: new CreateRole(roles),
      renameRole: new RenameRole(roles),
      deleteRole: new DeleteRole(roles),
      updateRolePermissions: new UpdateRolePermissions(roles),
      assignUserRole: new AssignUserRole(roles, userRoles),
      removeUserRole: new RemoveUserRole(roles, userRoles),
      getEffectivePermissions,
      listUsersForRole: new ListUsersForRole(roles, userRoles),
      createGroup: new CreateGroup(groups),
      updateGroup: new UpdateGroup(groups),
      deleteGroup: new DeleteGroup(groups),
      listGroups: new ListGroups(groups),
      listManageableGroups: new ListManageableGroups(groups),
      listGroupMembers: new ListGroupMembers(groups),
      addGroupMember: new AddGroupMember(groups),
      setGroupMemberRole: new SetGroupMemberRole(groups),
      removeGroupMember: new RemoveGroupMember(groups),
      resolveGroupAuthorization: new ResolveGroupAuthorization(groups),
      ...onboarding.useCases,
      trackUsage: new TrackUsage(usageRepo),
      getUsageSummary: new GetUsageSummary(usageRepo),
      registerJob: new RegisterJob(jobRepo),
      pingJob: new PingJob(jobRepo),
      failJob: new FailJob(jobRepo),
      listJobs: new ListJobs(jobRepo),
      createFlow: new CreateFlow(flows),
      deleteFlow: new DeleteFlow(flows),
      listFlows: new ListFlows(flows),
      listFlowsForUser: new ListFlowsForUser(flows),
      getFlowCanvas: new GetFlowCanvas(flows, flowNodes, flowEdges),
      updateFlow: new UpdateFlow(flows),
      createFlowNode: new CreateFlowNode(flowNodes),
      updateFlowNode: new UpdateFlowNode(flowNodes),
      updateFlowNodePosition: new UpdateFlowNodePosition(flowNodes),
      deleteFlowNode: new DeleteFlowNode(flowNodes),
      createFlowEdge: new CreateFlowEdge(flowEdges),
      deleteFlowEdge: new DeleteFlowEdge(flowEdges),
      setFlowEdgeBranchRule: new SetFlowEdgeBranchRule(flowEdges),
      addContextDoc: new AddContextDoc(flows),
      removeContextDoc: new RemoveContextDoc(flows),
      addSessionUpload: new AddSessionUpload(sessionUploads),
      removeSessionUpload: new RemoveSessionUpload(sessionUploads),
      retrieveDocumentChunks: new RetrieveDocumentChunks(embeddings, documentChunks),
      submitAnswerFeedback: new SubmitAnswerFeedback(answerFeedback),
      listAnswerFeedback: new ListAnswerFeedback(answerFeedback),
      triageAnswerFeedback: new TriageAnswerFeedback(answerFeedback),
      listCuratedChunks: new ListCuratedChunks(chunkCuration),
      searchKnowledge: new SearchKnowledge(embeddings, hybridRetriever),
      editChunk: new EditChunk(chunkCuration, embeddings),
      setChunkStatus: new SetChunkStatus(chunkCuration),
      tagChunks: new TagChunks(chunkCuration),
      revertChunk: new RevertChunk(chunkCuration),
      listChunkVersions: new ListChunkVersions(chunkCuration),
      reindexAllDocuments: new ReindexAllDocuments(reindexSource, documentIndexer, jobRepo),
      grantFlowOwner: new GrantFlowOwner(flows),
      startSession: new StartSession(sessions, flows, flowNodes, flowEdges, flowVersions),
      ...buildFlowTestUseCases({ sessions, sessionMessages, sessionStepOutputs, flows, flowNodes, flowEdges, flowVersions, usage: usageRepo, seedProposer }),
      listSessions: new ListSessions(sessions),
      // Keyset-paginated variants of the two list use cases (phase Group A
      // item 4). Additive server support; tRPC exposure follows.
      listSessionsPage: new ListSessionsPage(sessions),
      listAllSessions: new ListAllSessions(sessions),
      listAllSessionsPage: new ListAllSessionsPage(sessions),
      getSession: new GetSession(sessions, sessionMessages, flows, flowNodes, flowEdges, flowVersions),
      // Leaner turn-scoped variant of getSession: the tail of the transcript
      // plus a SQL-side aggregation of gathered context, so the streaming route
      // stops loading the whole history on every turn (scaling wall #1).
      getSessionForTurn: new GetSessionForTurn(sessions, sessionMessages, flows, flowNodes, flowEdges, flowVersions, flowMemory.repos.flowLessons),
      ...flowMemory.useCases,
      resolveSessionAccess: new ResolveSessionAccess(sessionParticipants, auditLogger),
      revokeSessionParticipant: new RevokeSessionParticipant(sessionParticipants, auditLogger),
      runTurn: new RunTurn(sessionMessages, flowEdges, unitOfWork, notifyOnSessionComplete, notifyOnStepComplete, flowVersions),
      // The turn lease (scaling wall #3) as one unit: claim (with holder-name
      // resolution), heartbeat, release — so the stream route stops reaching
      // into the session/user repos directly for the lease.
      turnLease: new TurnLease(sessions, users),
      publishFlowVersion: new PublishFlowVersion(flows, flowNodes, flowEdges, flowVersions, auditLogger, skillsAndMcp.repos.mcpServers),
      ...buildFlowPortability({ flows, flowNodes, flowEdges, objectStorage, auditLogger, skillsAndMcp }),
      listFlowVersions: new ListFlowVersions(flowVersions),
      getFlowVersion: new GetFlowVersion(flowVersions),
      restoreFlowVersion: new RestoreFlowVersion(flowVersions, auditLogger),
      syncFlowDraft: new SyncFlowDraft(flows, flowNodes, flowEdges, flowVersions),
      ...extraction.useCases,
      runAutoNode: new RunAutoNode(sessions, llm, nodeExecutors, sessionStepOutputs),
      applyAutoNodeResult: new ApplyAutoNodeResult(sessions, flowNodes, flowEdges, sessionStepOutputs, notifyOnSessionComplete, notifyOnStepComplete),
      scheduleNodeEvent: new ScheduleNodeEvent(schedules, clock, llm),
      advanceScheduledNode: new AdvanceScheduledNode(sessions, flowEdges, notifyOnSessionComplete, notifyOnStepComplete),
      notifyOnSessionComplete,
      notifyOnFlowShared,
      listScheduleRuns: new ListScheduleRuns(scheduleRuns),
      overrideBranch: new OverrideBranch(sessions, flowEdges),
      rewindToFork: new RewindToFork(sessions, sessionMessages),
      confirmStepAdvance: new ConfirmStepAdvance(sessions, flowEdges, flowVersions, notifyOnStepComplete),
      getValueDashboard: new GetValueDashboard(analyticsRepo, usageRepo),
      recordManualEstimate: new RecordManualEstimate(sessions),
      getGovernanceDashboard: new GetGovernanceDashboard(usageRepo, budgets, users, flows),
      createBudget: new CreateBudget(budgets),
      updateBudget: new UpdateBudget(budgets),
      deleteBudget: new DeleteBudget(budgets),
      listBudgets: new ListBudgets(budgets),
      getUserUsage: new GetUserUsage(systemSettings, budgets, userRoles, usageRepo),
      getUsageLimitsEnabled: new GetUsageLimitsEnabled(systemSettings),
      setUsageLimitsEnabled: new SetUsageLimitsEnabled(systemSettings),
      getFlowDeepDive: new GetFlowDeepDive(flows, flowNodes, analyticsRepo, sessionStepOutputs, flowEdges),
      ...approvalUseCases,
      ...peopleUseCases,
      ...lookupSources.useCases,
      ...skillsAndMcp.useCases,
      ...automation.useCases,
      ...signing.useCases,
      ...buildCertificateSigning({ approvals, flowNodes, sessionMessages, sessionStepOutputs, objectStorage, users, documentGenerator, auditLogger, drawnSignatures: signing.drawnSignatures, loadSignatureConfig: () => runtimeConfig.getSignatureConfig(), pdfConverter: signing.pdfConverter, engine: signing.signatureEngine, resolveSubject: approvalUseCases.resolveApprovalSubject, decide: approvalUseCases.decideApproval, decideApproval: approvalUseCases.decideApproval, sessions, clock }),
      ...buildPresentationUseCases({ systemSettings, objectStorage, auditLogger, auditQuery, loadLoginNotice: () => runtimeConfig.getLoginNoticeConfig() }),
    },
  };
};

export const getContainer = () => {
  if (globalForContainer._wayfinder_container) {
    return globalForContainer._wayfinder_container;
  }
  globalForContainer._wayfinder_container = build();
  return globalForContainer._wayfinder_container;
};

export type Container = ReturnType<typeof getContainer>;
