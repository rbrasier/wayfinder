import { SpanKind, type Attributes } from "@opentelemetry/api";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace-node";
import { describe, expect, it } from "vitest";
import { RedactingSpanExporter } from "./redacting-span-exporter";

const spanContext = { traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331", traceFlags: 1 };

const spanOf = (
  kind: SpanKind,
  name: string,
  attributes: Attributes,
  extra: Partial<Pick<ReadableSpan, "events" | "status" | "links">> = {},
): ReadableSpan =>
  ({
    name,
    kind,
    spanContext: () => spanContext,
    attributes,
    startTime: [1, 0],
    endTime: [2, 0],
    duration: [1, 0],
    status: extra.status ?? { code: 0 },
    links: extra.links ?? [],
    events: extra.events ?? [],
    ended: true,
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
  }) as unknown as ReadableSpan;

const exportThrough = (span: ReadableSpan): ReadableSpan => {
  const exported: ReadableSpan[] = [];
  const inner: SpanExporter = {
    export: (spans, done) => {
      exported.push(...spans);
      done({ code: 0 });
    },
    shutdown: async () => undefined,
  };
  new RedactingSpanExporter(inner).export([span], () => undefined);
  return exported[0]!;
};

describe("RedactingSpanExporter", () => {
  it("keeps an incoming span's path and drops its query, in the name and every URL attribute", () => {
    const exported = exportThrough(
      spanOf(SpanKind.SERVER, "GET /api/trpc/sessions.get?input=%7B%22name%22%3A%22Jo%22%7D", {
        "http.target": "/api/trpc/sessions.get?input=secret",
        "http.url": "https://wayfinder.example/api/trpc/sessions.get?input=secret",
        "url.full": "https://wayfinder.example/flows?q=secret",
        "url.path": "/flows?q=secret",
        "url.query": "q=secret",
        "next.span_name": "GET /api/trpc/sessions.get?input=secret",
        "http.method": "GET",
      }),
    );

    expect(exported.name).toBe("GET /api/trpc/sessions.get");
    expect(exported.attributes).toEqual({
      "http.target": "/api/trpc/sessions.get",
      "http.url": "https://wayfinder.example/api/trpc/sessions.get",
      "url.full": "https://wayfinder.example/flows",
      "url.path": "/flows",
      "url.query": "[redacted]",
      "next.span_name": "GET /api/trpc/sessions.get",
      "http.method": "GET",
    });
  });

  it("keeps only the origin of an outgoing call, which can name stored objects in its path", () => {
    const exported = exportThrough(
      spanOf(SpanKind.CLIENT, "fetch PUT https://bucket.s3.amazonaws.com/documents/Quarterly%20report.docx?X-Amz-Signature=abc", {
        "http.url": "https://bucket.s3.amazonaws.com/documents/Quarterly%20report.docx?X-Amz-Signature=abc",
        "url.full": "https://bucket.s3.amazonaws.com/documents/Quarterly%20report.docx",
        "http.target": "/documents/Quarterly%20report.docx",
        "url.path": "/documents/Quarterly%20report.docx",
        "next.span_name": "fetch PUT https://bucket.s3.amazonaws.com/documents/Quarterly%20report.docx",
        "net.peer.name": "bucket.s3.amazonaws.com",
      }),
    );

    expect(exported.name).toBe("fetch PUT https://bucket.s3.amazonaws.com");
    expect(exported.attributes).toEqual({
      "http.url": "https://bucket.s3.amazonaws.com",
      "url.full": "https://bucket.s3.amazonaws.com",
      "http.target": "[redacted]",
      "url.path": "[redacted]",
      "next.span_name": "fetch PUT https://bucket.s3.amazonaws.com",
      "net.peer.name": "bucket.s3.amazonaws.com",
    });
  });

  // Better Auth's reset link carries its token in the path, not the query, and
  // the token resets the account's password until it expires.
  it("redacts the password-reset token wherever an incoming path is kept", () => {
    const token = "Zx9Kq2Lr7Tn4Vb1Wc8Yd";
    const exported = exportThrough(
      spanOf(SpanKind.SERVER, `GET /api/auth/reset-password/${token}?callbackURL=/reset`, {
        "http.target": `/api/auth/reset-password/${token}?callbackURL=/reset`,
        "url.path": `/api/auth/reset-password/${token}`,
        "url.full": `https://wayfinder.example/api/auth/reset-password/${token}?callbackURL=/reset`,
        "next.span_name": `GET /api/auth/reset-password/${token}`,
      }),
    );

    expect(exported.name).toBe("GET /api/auth/reset-password/[redacted]");
    expect(exported.attributes).toEqual({
      "http.target": "/api/auth/reset-password/[redacted]",
      "url.path": "/api/auth/reset-password/[redacted]",
      "url.full": "https://wayfinder.example/api/auth/reset-password/[redacted]",
      "next.span_name": "GET /api/auth/reset-password/[redacted]",
    });
    expect(JSON.stringify(exported)).not.toContain(token);
  });

  it("leaves other paths under the auth route alone", () => {
    const exported = exportThrough(spanOf(SpanKind.SERVER, "GET /api/auth/callback/oidc?code=abc", {}));

    expect(exported.name).toBe("GET /api/auth/callback/oidc");
  });

  it("redacts URLs in a link's attributes too", () => {
    const exported = exportThrough(
      spanOf(SpanKind.CLIENT, "GET", {}, {
        links: [{ context: spanContext, attributes: { "url.full": "https://host.example/private/key?sig=abc" } }],
      }),
    );

    expect(exported.links).toEqual([{ context: spanContext, attributes: { "url.full": "https://host.example" } }]);
  });

  it("drops a query from a path in an internal span's name", () => {
    const exported = exportThrough(spanOf(SpanKind.INTERNAL, "render route (app) /sessions?tab=mine", {}));

    expect(exported.name).toBe("render route (app) /sessions");
  });

  it("redacts a URL it cannot parse rather than passing it through", () => {
    const exported = exportThrough(spanOf(SpanKind.CLIENT, "GET", { "http.url": "not a url?token=secret" }));

    expect(exported.attributes["http.url"]).toBe("[redacted]");
  });

  // A database error's message is the failed SQL with its parameters, which can
  // be a person's message or a document's text; V8 stacks begin with it too.
  it("keeps an error's type but not its message or stack", () => {
    const failure = "Failed query: insert into app_messages (content) values ($1) params: a private note from the user";
    const exported = exportThrough(
      spanOf(
        SpanKind.SERVER,
        "POST /api/chat",
        { "http.error_name": "Error", "http.error_message": failure, "error.type": "DrizzleQueryError" },
        {
          status: { code: 2, message: failure },
          events: [
            {
              name: "exception",
              time: [1, 5],
              attributes: {
                "exception.type": "DrizzleQueryError",
                "exception.message": failure,
                "exception.stacktrace": `DrizzleQueryError: ${failure}\n    at query (db.ts:1:1)`,
              },
            },
          ],
        },
      ),
    );

    expect(exported.status).toEqual({ code: 2 });
    expect(exported.attributes).toEqual({
      "http.error_name": "Error",
      "http.error_message": "[redacted]",
      "error.type": "DrizzleQueryError",
    });
    expect(exported.events).toEqual([
      {
        name: "exception",
        time: [1, 5],
        attributes: {
          "exception.type": "DrizzleQueryError",
          "exception.message": "[redacted]",
          "exception.stacktrace": "[redacted]",
        },
      },
    ]);
    expect(JSON.stringify(exported.events)).not.toContain("private note");
  });

  it("leaves the span's identity, timing and the original span untouched", () => {
    const original = spanOf(SpanKind.SERVER, "GET /a?b=c", { "url.query": "b=c" });
    const exported = exportThrough(original);

    expect(exported.spanContext()).toEqual(spanContext);
    expect(exported.startTime).toEqual([1, 0]);
    expect(exported.kind).toBe(SpanKind.SERVER);
    expect(original.name).toBe("GET /a?b=c");
    expect(original.attributes["url.query"]).toBe("b=c");
  });
});
