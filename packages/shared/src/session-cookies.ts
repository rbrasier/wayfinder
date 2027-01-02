// Better Auth prefixes the session cookie with __Secure- whenever BETTER_AUTH_URL
// is https (better-auth/dist/cookies/index.mjs). Behind a TLS-terminating load
// balancer that is the only cookie the browser holds, so reading the plain name
// alone leaves every request anonymous. The secure name is checked first, the
// same order Better Auth's own getCookie uses.
export const SESSION_COOKIE_NAMES = [
  "__Secure-better-auth.session_token",
  "better-auth.session_token",
] as const;

// The second cookie of ADR-059's layered session. It carries who is being viewed
// as, and confers no authentication of its own — presented without a valid
// session cookie it resolves as nobody.
export const IMPERSONATION_COOKIE_NAME = "wf.impersonation";

const FORWARDED_NAMES: ReadonlySet<string> = new Set([...SESSION_COOKIE_NAMES, IMPERSONATION_COOKIE_NAME]);

/**
 * The part of a `Cookie` header that says who is asking. Both cookies or neither: a
 * server component that sent only the session would render an admin's own data under
 * a banner naming someone else (ADR-059 §3b).
 */
export const pickSessionCookies = (cookieHeader: string | null): string | null => {
  const kept = (cookieHeader ?? "")
    .split(";")
    .map((pair) => pair.trim())
    .filter((pair) => FORWARDED_NAMES.has(pair.slice(0, pair.indexOf("="))));
  return kept.length > 0 ? kept.join("; ") : null;
};
