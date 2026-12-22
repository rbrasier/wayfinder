import { createHmac, timingSafeEqual } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_INVITE_DAYS = 7;

// Bound into the signature so nothing else signed with the same secret can be
// presented as an invite.
const SIGNATURE_PURPOSE = "session-invite";
const SEGMENT_SEPARATOR = ".";

const sign = (sessionId: string, expiresAtMs: number, secret: string): string =>
  createHmac("sha256", secret)
    .update([SIGNATURE_PURPOSE, sessionId, expiresAtMs].join(":"))
    .digest("base64url");

/**
 * Issues the token that a Collaborate link carries: `<expiry>.<signature>`.
 *
 * The expiry is rounded up to a UTC day boundary so that a chat which is polled
 * returns the same token all day instead of a new one on every read.
 */
export const issueSessionInvite = (sessionId: string, now: Date, secret: string): string => {
  const expiresAtMs = (Math.floor(now.getTime() / DAY_MS) + 1 + SESSION_INVITE_DAYS) * DAY_MS;
  return `${expiresAtMs}${SEGMENT_SEPARATOR}${sign(sessionId, expiresAtMs, secret)}`;
};

export const isSessionInviteValid = (
  invite: string,
  sessionId: string,
  now: Date,
  secret: string,
): boolean => {
  const [expiry, signature, ...rest] = invite.split(SEGMENT_SEPARATOR);
  if (!expiry || !signature || rest.length > 0) return false;

  const expiresAtMs = Number(expiry);
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= now.getTime()) return false;

  const expected = Buffer.from(sign(sessionId, expiresAtMs, secret));
  const presented = Buffer.from(signature);
  // timingSafeEqual throws on a length mismatch.
  return presented.length === expected.length && timingSafeEqual(presented, expected);
};
