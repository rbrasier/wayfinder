import type { Express, Request } from "express";
import { getContainer } from "#api/lib/container";
import { buildApplicationRouter } from "./application-routes.js";
import { isVerifiedUiCaller, requireUiCaller } from "./ui-caller.js";

const logRouteError = (error: unknown, request: Request): void => {
  const { errorLogger } = getContainer().services;
  void errorLogger.log({
    level: "error",
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack ?? null : null,
    page: request.path,
    metadata: { method: request.method },
  });
};

/**
 * Mounts everything under /api, for a Wayfinder UI holding `uiBackendSecret` and
 * nobody else. Call it before any middleware that reads bodies or answers
 * cross-origin requests: these routes read their own bodies, each with its own
 * limit, and no other site's page may call them (ADR-071 §4).
 */
export const mountApplication = (app: Express, uiBackendSecret: string): void => {
  // Built now rather than on the first request, so bad configuration stops startup.
  const container = getContainer();
  app.use(
    "/api",
    requireUiCaller(uiBackendSecret),
    buildApplicationRouter({
      publicOrigin: new URL(container.env.BETTER_AUTH_URL).origin,
      isTrustedCaller: isVerifiedUiCaller,
      onError: logRouteError,
    }),
  );
};
