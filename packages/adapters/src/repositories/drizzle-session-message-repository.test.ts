import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  buildAggregateGatheredContextStatement,
  buildStepAssistantMessagesStatement,
  buildLatestBySessionStatement,
  buildListSinceStatement,
  buildListSinceSeqStatement,
  buildSessionListLastAssistantStatement,
  buildSessionListBestConfidenceStatement,
  toSessionMessage,
} from "./drizzle-session-message-repository";

// The pagination queries are what keep a long session's per-turn read bounded
// (scaling wall #1). A live DB is needed to prove the ordering behaviour, so
// here we lock in the generated SQL shape so it can never silently regress to an
// unbounded full-history scan.
const render = (now: Parameters<PgDialect["sqlToQuery"]>[0]) => new PgDialect().sqlToQuery(now);

describe("buildLatestBySessionStatement", () => {
  it("bounds the read with a LIMIT and filters by session", () => {
    const { sql, params } = render(buildLatestBySessionStatement("session-1", 20));
    const text = sql.toLowerCase();

    expect(text).toContain("where");
    expect(text).toContain("limit");
    expect(params).toContain("session-1");
    expect(params).toContain(20);
  });

  it("takes the newest rows by ordering on created_at descending", () => {
    const { sql } = render(buildLatestBySessionStatement("session-1", 5));
    const text = sql.toLowerCase();

    expect(text).toContain("order by");
    expect(text).toContain("desc");
  });
});

describe("buildAggregateGatheredContextStatement", () => {
  it("reads only the contextGathered slice of ai_payload and orders by seq", () => {
    const { sql, params } = render(buildAggregateGatheredContextStatement("session-agg"));
    const text = sql.toLowerCase();

    expect(text).toContain("ai_payload");
    expect(text).toContain("'contextgathered'");
    expect(text).toContain("order by");
    expect(text).toContain("asc");
    expect(text).toContain("role");
    expect(text).toContain("step_node_id");
    expect(params).toContain("session-agg");
  });

  it("also reads a system message, which carries insights only when it opens an unattended run", () => {
    const { sql } = render(buildAggregateGatheredContextStatement("session-agg"));

    expect(sql.toLowerCase()).toMatch(/role"? in \('assistant', 'system'\)/);
  });

  it("filters out messages whose contextGathered is not a JSON array", () => {
    const { sql } = render(buildAggregateGatheredContextStatement("session-agg"));
    const text = sql.toLowerCase();
    expect(text).toContain("jsonb_typeof");
    expect(text).toContain("'array'");
  });
});

describe("buildStepAssistantMessagesStatement", () => {
  it("scopes to one node's assistant messages and orders by seq without touching jsonb", () => {
    const { sql, params } = render(buildStepAssistantMessagesStatement("session-1", "node-appr"));
    const text = sql.toLowerCase();

    expect(text).toContain("step_node_id");
    expect(text).toContain("role");
    expect(text).toContain("order by");
    expect(text).toContain("asc");
    // The key check happens in TS, so the query must stay a plain scan.
    expect(text).not.toContain("contextgathered");
    expect(params).toContain("session-1");
    expect(params).toContain("node-appr");
  });
});

describe("buildListSinceStatement", () => {
  it("returns only rows created after the cursor, in chronological order", () => {
    const after = new Date("2026-07-03T00:00:00.000Z");
    const { sql, params } = render(buildListSinceStatement("session-2", after));
    const text = sql.toLowerCase();

    expect(text).toContain("where");
    expect(text).toContain("order by");
    expect(text).toContain("asc");
    expect(params).toContain("session-2");
    expect(params).toContain(after);
  });
});

describe("buildSessionListLastAssistantStatement", () => {
  it("takes one newest assistant row per session across the whole batch", () => {
    const { sql, params } = render(
      buildSessionListLastAssistantStatement(["session-1", "session-2"]),
    );
    const text = sql.toLowerCase();

    // DISTINCT ON + seq DESC is what keeps this the latest assistant message per
    // session rather than a full-history scan (scaling wall #1).
    expect(text).toContain("distinct on");
    expect(text).toContain("order by");
    expect(text).toContain("desc");
    expect(text).toContain("'assistant'");
    expect(params).toContain("session-1");
    expect(params).toContain("session-2");
  });
});

describe("buildSessionListBestConfidenceStatement", () => {
  it("aggregates the highest confidence per session and step in one grouped query", () => {
    const { sql, params } = render(
      buildSessionListBestConfidenceStatement(["session-1", "session-2"]),
    );
    const text = sql.toLowerCase();

    expect(text).toContain("max(");
    expect(text).toContain("group by");
    expect(text).toContain("'assistant'");
    expect(text).toContain("is not null");
    expect(params).toContain("session-1");
    expect(params).toContain("session-2");
  });
});

describe("buildListSinceSeqStatement", () => {
  it("returns only rows after the seq cursor, ordered by seq ascending", () => {
    const { sql, params } = render(buildListSinceSeqStatement("session-3", 42));
    const text = sql.toLowerCase();

    expect(text).toContain("where");
    expect(text).toContain("seq");
    expect(text).toContain("order by");
    expect(text).toContain("asc");
    expect(params).toContain("session-3");
    expect(params).toContain(42);
  });
});

describe("toSessionMessage", () => {
  const changedAt = new Date("2026-12-03T10:00:00Z");
  const row = {
    id: "message-1",
    session_id: "session-1",
    role: "assistant" as const,
    content: "Done.",
    sender_user_id: null,
    confidence: 95,
    step_node_id: "node-1",
    document: null,
    document_status: "pending" as const,
    document_status_changed_at: changedAt,
    ai_payload: null,
    seq: 7,
    created_at: changedAt,
  };

  // A generation lost to a restart leaves the row pending forever; reading it as
  // failed is what surfaces the regenerate action instead of an endless spinner.
  it("reads a document left pending past the stale window as failed", () => {
    const message = toSessionMessage(row, new Date("2026-12-03T10:16:00Z"));

    expect(message.documentStatus).toBe("failed");
  });

  it("applies the stale window to a raw-SQL row whose timestamp arrives as a string", () => {
    const rawRow = { ...row, document_status_changed_at: "2026-12-03 10:00:00+00" as unknown as Date };

    const message = toSessionMessage(rawRow, new Date("2026-12-03T10:16:00Z"));

    expect(message.documentStatus).toBe("failed");
  });

  it("reads a recently pending document as pending", () => {
    const message = toSessionMessage(row, new Date("2026-12-03T10:05:00Z"));

    expect(message.documentStatus).toBe("pending");
  });
});
