import { z } from "zod";

// What the UI and the backend agree on about the connection between them, before
// any application request is understood (ADR-071 §4, ADR-072).
export const UI_CALLER_HEADER = "x-wayfinder-caller";
export const CONTRACT_HEADER = "x-wayfinder-contract";
export const LINK_PROBLEM_HEADER = "x-wayfinder-link-problem";

export const UI_CALLER_ISSUER = "wayfinder-ui";
export const UI_CALLER_AUDIENCE = "wayfinder-backend";
export const UI_CALLER_ALGORITHM = "HS256";
export const UI_CALLER_LIFETIME_SECONDS = 60;
// The two tiers are separate machines whose clocks are never quite the same.
export const UI_CALLER_CLOCK_TOLERANCE_SECONDS = 30;
// HS256 is only as strong as its key; RFC 7518 §3.2 asks for at least 256 bits.
export const UI_BACKEND_SECRET_MIN_LENGTH = 32;

export const uiCallerClaimsSchema = z.object({
  method: z.string(),
  path: z.string(),
  contract: z.number().int(),
});

export type UiCallerClaims = z.infer<typeof uiCallerClaimsSchema>;

const linkProblemSchema = z.discriminatedUnion("kind", [
  // The browser tab is older than the UI server: refreshing fixes it.
  z.object({ kind: z.literal("browser-outdated") }),
  // The two servers disagree: only an operator can fix it.
  z.object({ kind: z.literal("contract-mismatch"), uiContract: z.number(), backendContract: z.number() }),
  // The backend did not accept the UI's signature: their secrets, or clocks, differ.
  z.object({ kind: z.literal("caller-refused") }),
  z.object({ kind: z.literal("backend-unavailable") }),
  z.object({ kind: z.literal("backend-timeout") }),
]);

export type LinkProblem = z.infer<typeof linkProblemSchema>;

const STATUS: Readonly<Record<LinkProblem["kind"], number>> = {
  "browser-outdated": 409,
  "contract-mismatch": 409,
  "caller-refused": 401,
  "backend-unavailable": 502,
  "backend-timeout": 504,
};

const MESSAGE: Readonly<Record<LinkProblem["kind"], string>> = {
  "browser-outdated": "This page is out of date. Refresh to continue.",
  "contract-mismatch": "The UI and backend versions don't match.",
  "caller-refused": "Unauthorized",
  "backend-unavailable": "Backend unavailable.",
  "backend-timeout": "Backend timed out.",
};

export const linkProblemStatus = (problem: LinkProblem): number => STATUS[problem.kind];

// In a header as well as the body, so a caller can recognise the problem without
// consuming a body that something else, such as the tRPC client, will read.
export const linkProblemHeaders = (problem: LinkProblem): Record<string, string> => ({
  [LINK_PROBLEM_HEADER]: JSON.stringify(problem),
});

export const linkProblemBody = (problem: LinkProblem): { error: string } => ({ error: MESSAGE[problem.kind] });

export const linkProblemResponse = (problem: LinkProblem): Response =>
  Response.json(linkProblemBody(problem), {
    status: linkProblemStatus(problem),
    headers: linkProblemHeaders(problem),
  });

export const readLinkProblem = (headers: Headers): LinkProblem | null => {
  const raw = headers.get(LINK_PROBLEM_HEADER);
  if (!raw) return null;
  try {
    return linkProblemSchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
};

export const readContract = (raw: string | null | undefined): number | null =>
  raw && /^\d+$/.test(raw) ? Number(raw) : null;
