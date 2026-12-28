import { analyticsRouter } from "./routers/analytics";
import { approvalRouter } from "./routers/approval";
import { auditRouter } from "./routers/audit";
import { bootstrapRouter } from "./routers/bootstrap";
import { documentRouter } from "./routers/document";
import { signaturesRouter } from "./routers/signatures";
import { errorRouter } from "./routers/error";
import { extractionRouter } from "./routers/extraction";
import { feedbackRouter } from "./routers/feedback";
import { featureFlagRouter } from "./routers/feature-flag";
import { flowRouter } from "./routers/flow";
import { automationRouter } from "./routers/automation";
import { agentRouter } from "./routers/agent";
import { agentTaskRouter } from "./routers/agent-task";
import { eventWatchRouter } from "./routers/event-watch";
import { flowVersionRouter } from "./routers/flow-version";
import { flowTestRouter } from "./routers/flow-test";
import { governanceRouter } from "./routers/governance";
import { groupRouter } from "./routers/group";
import { impersonationRouter } from "./routers/impersonation";
import { hrRouter } from "./routers/hr";
import { knowledgeRouter } from "./routers/knowledge";
import { legalHoldRouter } from "./routers/legal-hold";
import { lookupSourceRouter } from "./routers/lookup-source";
import { mcpServerRouter } from "./routers/mcp-server";
import { messageRouter } from "./routers/message";
import { n8nRouter } from "./routers/n8n";
import { organisationRouter } from "./routers/organisation";
import { peopleRouter } from "./routers/people";
import { roleRouter } from "./routers/role";
import { scheduleRouter } from "./routers/schedule";
import { sessionRouter } from "./routers/session";
import { settingsRouter } from "./routers/settings";
import { flowMemoryRouter } from "./routers/flow-memory";
import { skillRouter } from "./routers/skill";
import { usageRouter } from "./routers/usage";
import { userRouter } from "./routers/user";
import { router } from "./trpc";

export const appRouter = router({
  bootstrap: bootstrapRouter,
  user: userRouter,
  error: errorRouter,
  message: messageRouter,
  featureFlag: featureFlagRouter,
  usage: usageRouter,
  flow: flowRouter,
  automation: automationRouter,
  agent: agentRouter,
  agentTask: agentTaskRouter,
  eventWatch: eventWatchRouter,
  flowVersion: flowVersionRouter,
  flowTest: flowTestRouter,
  extraction: extractionRouter,
  role: roleRouter,
  group: groupRouter,
  impersonation: impersonationRouter,
  organisation: organisationRouter,
  session: sessionRouter,
  schedule: scheduleRouter,
  settings: settingsRouter,
  n8n: n8nRouter,
  analytics: analyticsRouter,
  governance: governanceRouter,
  approval: approvalRouter,
  document: documentRouter,
  signatures: signaturesRouter,
  people: peopleRouter,
  hr: hrRouter,
  knowledge: knowledgeRouter,
  feedback: feedbackRouter,
  skill: skillRouter,
  flowMemory: flowMemoryRouter,
  lookupSource: lookupSourceRouter,
  mcpServer: mcpServerRouter,
  audit: auditRouter,
  legalHold: legalHoldRouter,
});

export type AppRouter = typeof appRouter;
