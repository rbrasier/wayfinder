import express, { type Router } from "express";
import * as approvalsApprovalIdEvidence from "./routes/approvals/[approvalId]/evidence/route";
import * as authAll from "./routes/auth/[...all]/route";
import * as authCert from "./routes/auth/cert/route";
import * as authTestSession from "./routes/auth/test-session/route";
import * as brandingLogo from "./routes/branding/logo/route";
import * as chatSessionIdStream from "./routes/chat/[sessionId]/stream/route";
import * as chatSessionIdUploads from "./routes/chat/[sessionId]/uploads/route";
import * as chatSessionIdUploadsUploadId from "./routes/chat/[sessionId]/uploads/[uploadId]/route";
import * as devLogin from "./routes/dev-login/route";
import * as documentsDocumentId from "./routes/documents/[documentId]/route";
import * as flowsIdContextDocs from "./routes/flows/[id]/context-docs/route";
import * as flowsIdExport from "./routes/flows/[id]/export/route";
import * as flowsIdNodesNodeIdTemplate from "./routes/flows/[id]/nodes/[nodeId]/template/route";
import * as flowsIdNodesNodeIdTemplateAnalyse from "./routes/flows/[id]/nodes/[nodeId]/template/analyse/route";
import * as flowsIdNodesNodeIdTemplateDraft from "./routes/flows/[id]/nodes/[nodeId]/template/draft/route";
import * as flowsImport from "./routes/flows/import/route";
import * as impersonationExtend from "./routes/impersonation/extend/route";
import * as impersonationStart from "./routes/impersonation/start/route";
import * as impersonationStop from "./routes/impersonation/stop/route";
import * as internalSchedulerTick from "./routes/internal/scheduler/tick/route";
import * as sessionsSessionIdEvents from "./routes/sessions/[sessionId]/events/route";
import * as signingCscCallback from "./routes/signing/csc/callback/route";
import * as synthesiseDocumentsDocumentId from "./routes/synthesise/documents/[documentId]/route";
import * as synthesiseRunsRunIdArtifactsArtifact from "./routes/synthesise/runs/[runId]/artifacts/[artifact]/route";
import * as testAiScript from "./routes/test/ai-script/route";
import * as testNotifications from "./routes/test/notifications/route";
import * as testSeed from "./routes/test/seed/route";
import * as testTeardown from "./routes/test/teardown/route";
import * as testWatchSource from "./routes/test/watch-source/route";
import * as triggersFlowId from "./routes/triggers/[flowId]/route";
import * as trpcTrpc from "./routes/trpc/[trpc]/route";
import { toExpressHandler, type WebHandler, type WebHandlerContext, type WebHandlerOptions } from "./web-handler.js";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

type Method = (typeof METHODS)[number];

// Declared as methods, not properties, so a route may name the parameters it expects.
type RouteModule = {
  [method in Method]?: { handle(request: Request, context: WebHandlerContext): Response | Promise<Response> }["handle"];
};

export interface ApplicationRoute {
  // Below /api, in Express's notation.
  readonly path: string;
  readonly route: RouteModule;
}

// A catch-all comes after the addresses it would otherwise swallow.
export const APPLICATION_ROUTES: readonly ApplicationRoute[] = [
  { path: "/approvals/:approvalId/evidence", route: approvalsApprovalIdEvidence },
  { path: "/auth/cert", route: authCert },
  { path: "/auth/test-session", route: authTestSession },
  { path: "/branding/logo", route: brandingLogo },
  { path: "/chat/:sessionId/stream", route: chatSessionIdStream },
  { path: "/chat/:sessionId/uploads", route: chatSessionIdUploads },
  { path: "/chat/:sessionId/uploads/:uploadId", route: chatSessionIdUploadsUploadId },
  { path: "/dev-login", route: devLogin },
  { path: "/documents/:documentId", route: documentsDocumentId },
  { path: "/flows/:id/context-docs", route: flowsIdContextDocs },
  { path: "/flows/:id/export", route: flowsIdExport },
  { path: "/flows/:id/nodes/:nodeId/template", route: flowsIdNodesNodeIdTemplate },
  { path: "/flows/:id/nodes/:nodeId/template/analyse", route: flowsIdNodesNodeIdTemplateAnalyse },
  { path: "/flows/:id/nodes/:nodeId/template/draft", route: flowsIdNodesNodeIdTemplateDraft },
  { path: "/flows/import", route: flowsImport },
  { path: "/impersonation/extend", route: impersonationExtend },
  { path: "/impersonation/start", route: impersonationStart },
  { path: "/impersonation/stop", route: impersonationStop },
  { path: "/internal/scheduler/tick", route: internalSchedulerTick },
  { path: "/sessions/:sessionId/events", route: sessionsSessionIdEvents },
  { path: "/signing/csc/callback", route: signingCscCallback },
  { path: "/synthesise/documents/:documentId", route: synthesiseDocumentsDocumentId },
  { path: "/synthesise/runs/:runId/artifacts/:artifact", route: synthesiseRunsRunIdArtifactsArtifact },
  { path: "/test/ai-script", route: testAiScript },
  { path: "/test/notifications", route: testNotifications },
  { path: "/test/seed", route: testSeed },
  { path: "/test/teardown", route: testTeardown },
  { path: "/test/watch-source", route: testWatchSource },
  { path: "/triggers/:flowId", route: triggersFlowId },
  { path: "/trpc/:trpc", route: trpcTrpc },
  { path: "/auth/*", route: authAll },
];

const refuseMethod: WebHandler = () => Response.json({ error: "Method not allowed" }, { status: 405 });
const refuseAddress: WebHandler = () => Response.json({ error: "Not found" }, { status: 404 });

export const buildApplicationRouter = (options: WebHandlerOptions): Router => {
  const router = express.Router();
  for (const { path, route } of APPLICATION_ROUTES) {
    const address = router.route(path);
    for (const method of METHODS) {
      const handler = route[method];
      if (handler) address[method.toLowerCase() as Lowercase<Method>](toExpressHandler(handler, options));
    }
    address.all(toExpressHandler(refuseMethod, options));
  }
  router.use(toExpressHandler(refuseAddress, options));
  return router;
};
