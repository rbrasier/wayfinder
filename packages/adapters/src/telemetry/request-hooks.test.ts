import type { Span } from "@opentelemetry/api";
import type { ClientRequest, IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { redactHttpRequestUrls, redactUndiciRequestUrls } from "./request-hooks";

const spanWith = (attributes: Record<string, unknown>) => {
  const span = {
    attributes: { ...attributes },
    setAttribute(name: string, value: unknown) {
      span.attributes[name] = value;
      return span;
    },
  };
  return span;
};

const incoming = {} as IncomingMessage;
const outgoing = { getHeader: () => undefined } as unknown as ClientRequest;

// These run as each span starts, so a full URL is never held in memory; the
// exporter still redacts everything at export.
describe("redactHttpRequestUrls", () => {
  it("keeps an incoming path without its query or a reset token", () => {
    const span = spanWith({
      "http.target": "/api/auth/reset-password/secret-token?callbackURL=/x",
      "http.url": "https://wayfinder.example/flows?q=secret",
      "url.query": "q=secret",
    });

    redactHttpRequestUrls(span as unknown as Span, incoming);

    expect(span.attributes).toEqual({
      "http.target": "/api/auth/reset-password/[redacted]",
      "http.url": "https://wayfinder.example/flows",
      "url.query": "[redacted]",
    });
  });

  it("keeps only the origin of an outgoing call", () => {
    const span = spanWith({
      "http.url": "https://bucket.example/documents/report.docx?sig=abc",
      "http.target": "/documents/report.docx",
    });

    redactHttpRequestUrls(span as unknown as Span, outgoing);

    expect(span.attributes).toEqual({ "http.url": "https://bucket.example", "http.target": "[redacted]" });
  });
});

describe("redactUndiciRequestUrls", () => {
  it("keeps only the origin of a fetch call", () => {
    const span = spanWith({
      "url.full": "https://api.example/v1/records/Quarterly%20report?token=abc",
      "url.path": "/v1/records/Quarterly%20report",
      "url.query": "?token=abc",
      "http.request.method": "GET",
    });

    redactUndiciRequestUrls(span as unknown as Span);

    expect(span.attributes).toEqual({
      "url.full": "https://api.example",
      "url.path": "[redacted]",
      "url.query": "[redacted]",
      "http.request.method": "GET",
    });
  });
});
