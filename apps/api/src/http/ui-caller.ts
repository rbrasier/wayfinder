import type { Request, RequestHandler, Response } from "express";
import { jwtVerify } from "jose";
import {
  API_CONTRACT,
  UI_BACKEND_SECRET_MIN_LENGTH,
  UI_CALLER_ALGORITHM,
  UI_CALLER_AUDIENCE,
  UI_CALLER_CLOCK_TOLERANCE_SECONDS,
  UI_CALLER_HEADER,
  UI_CALLER_ISSUER,
  linkProblemBody,
  linkProblemHeaders,
  linkProblemStatus,
  uiCallerClaimsSchema,
  type LinkProblem,
  type UiCallerClaims,
} from "@wayfinder/shared";

const refuse = (response: Response, problem: LinkProblem): void => {
  response.status(linkProblemStatus(problem)).set(linkProblemHeaders(problem)).json(linkProblemBody(problem));
};

const verifiedRequests = new WeakSet<Request>();

export const isVerifiedUiCaller = (request: Request): boolean => verifiedRequests.has(request);

const readClaims = async (token: string | undefined, key: Uint8Array): Promise<UiCallerClaims | null> => {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: [UI_CALLER_ALGORITHM],
      issuer: UI_CALLER_ISSUER,
      audience: UI_CALLER_AUDIENCE,
      clockTolerance: UI_CALLER_CLOCK_TOLERANCE_SECONDS,
      requiredClaims: ["exp"],
    });
    return uiCallerClaimsSchema.safeParse(payload).data ?? null;
  } catch {
    return null;
  }
};

/**
 * Refuses every request that did not come from a Wayfinder UI on the same contract
 * (ADR-071 §4, ADR-072 §2). It proves which service is calling and nothing else:
 * the routes behind it still check who the user is.
 */
export const requireUiCaller = (secret: string): RequestHandler => {
  if (secret.length < UI_BACKEND_SECRET_MIN_LENGTH) {
    throw new Error(`UI_BACKEND_SECRET must be at least ${UI_BACKEND_SECRET_MIN_LENGTH} characters.`);
  }
  const key = new TextEncoder().encode(secret);

  return async (request, response, next) => {
    const claims = await readClaims(request.get(UI_CALLER_HEADER), key);
    if (!claims || claims.method !== request.method || claims.path !== request.originalUrl) {
      return refuse(response, { kind: "caller-refused" });
    }
    if (claims.contract !== API_CONTRACT) {
      return refuse(response, {
        kind: "contract-mismatch",
        uiContract: claims.contract,
        backendContract: API_CONTRACT,
      });
    }
    verifiedRequests.add(request);
    next();
  };
};
