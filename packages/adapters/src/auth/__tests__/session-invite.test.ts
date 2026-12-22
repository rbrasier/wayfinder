import { describe, expect, it } from "vitest";
import { isSessionInviteValid, issueSessionInvite, SESSION_INVITE_DAYS } from "../session-invite";

const SECRET = "test-secret";
const NOW = new Date("2026-12-23T10:15:00.000Z");
const daysLater = (days: number): Date => new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000);

describe("session invites", () => {
  const invite = issueSessionInvite("session-1", NOW, SECRET);

  it("admits the holder to the session it was issued for", () => {
    expect(isSessionInviteValid(invite, "session-1", NOW, SECRET)).toBe(true);
    expect(isSessionInviteValid(invite, "session-1", daysLater(SESSION_INVITE_DAYS), SECRET)).toBe(true);
  });

  it("is stable through the day, so polling does not churn the link", () => {
    expect(issueSessionInvite("session-1", new Date("2026-12-23T23:59:59.000Z"), SECRET)).toBe(invite);
  });

  it("is refused for another session, after expiry, or under another secret", () => {
    expect(isSessionInviteValid(invite, "session-2", NOW, SECRET)).toBe(false);
    expect(isSessionInviteValid(invite, "session-1", daysLater(SESSION_INVITE_DAYS + 1), SECRET)).toBe(false);
    expect(isSessionInviteValid(invite, "session-1", NOW, "another-secret")).toBe(false);
  });

  it("is refused when its expiry is extended", () => {
    const [expiry, signature] = invite.split(".");
    const extended = `${Number(expiry) + 1000}.${signature}`;
    expect(isSessionInviteValid(extended, "session-1", NOW, SECRET)).toBe(false);
  });

  it.each(["", ".", "true", "123", "abc.def", `${invite}.extra`])("refuses the malformed value %j", (value) => {
    expect(isSessionInviteValid(value, "session-1", NOW, SECRET)).toBe(false);
  });
});
