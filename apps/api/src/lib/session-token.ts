import { IMPERSONATION_COOKIE_NAME, SESSION_COOKIE_NAMES } from "@wayfinder/shared";

// Single source for reading the Better Auth session token out of a request's
// Cookie header. The tRPC context and every API route that authenticates from
// the raw request share this rather than re-implementing the same cookie split
// (the copies had drifted in whitespace/style). `Request` covers `NextRequest`
// too, so all callers pass their request straight through.
export const getSessionTokenFromRequest = (request: Request): string | null => {
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  const entries = cookie.split(";").map((entry) => entry.trim());
  for (const name of SESSION_COOKIE_NAMES) {
    const pair = entries.find((entry) => entry.startsWith(`${name}=`));
    if (pair) return pair.slice(name.length + 1);
  }
  return null;
};

// The second cookie of the layered session (ADR-059). Read alongside the session
// token everywhere a principal is resolved, so no entry point can accidentally
// resolve the admin while the UI is showing someone else.
export const getImpersonationCookieFromRequest = (request: Request): string | null => {
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  const pair = cookie
    .split(";")
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${IMPERSONATION_COOKIE_NAME}=`));
  return pair ? pair.slice(`${IMPERSONATION_COOKIE_NAME}=`.length) : null;
};
