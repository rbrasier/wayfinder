import { SpanKind, type Attributes, type Link } from "@opentelemetry/api";
import type { ReadableSpan, SpanExporter, TimedEvent } from "@opentelemetry/sdk-trace-node";

// Spans leave the process, so URLs are cut down before export. A
// query string can carry what a person typed (tRPC GET inputs), and outgoing
// paths name stored objects by their file names (S3 keys), so incoming spans
// keep the path without the query and outgoing spans keep only the origin.
//
// This runs at export rather than in a request hook because Next.js writes the
// raw request URL into the span name, `http.target` and `next.span_name`, and the
// full fetch URL into `http.url`, where no instrumentation hook can reach them.
//
// Errors keep their type only. A recorded exception carries the error's message
// and stack (and the span status repeats the message), and a database error's
// message is the failed SQL with its parameters: a person's message or a
// document's text.
export const REDACTED = "[redacted]";

const ERROR_TEXT_ATTRIBUTES = new Set(["exception.message", "exception.stacktrace", "http.error_message"]);

type Keep = "path" | "origin";

const FULL_URL_ATTRIBUTES = new Set(["http.url", "url.full"]);
const PATH_ATTRIBUTES = new Set(["http.target", "url.path"]);
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:\/\//i;

// Paths that carry a credential as a segment rather than in the query. Better
// Auth's password-reset link is /api/auth/reset-password/<token>; the token resets
// the account's password until it expires. Matched anywhere in the text, so a
// full URL and a span name are covered as well as a bare path.
const SECRET_PATH_SEGMENTS: readonly RegExp[] = [/(\/api\/auth\/reset-password\/)[^/?#\s]+/g];

const withoutSecretSegments = (value: string): string =>
  SECRET_PATH_SEGMENTS.reduce((text, pattern) => text.replace(pattern, `$1${REDACTED}`), value);

export const withoutQuery = (value: string): string => withoutSecretSegments(value.split("?")[0] ?? value);

export const originOf = (value: string): string => {
  try {
    const origin = new URL(value).origin;
    return origin === "null" ? REDACTED : origin;
  } catch {
    return REDACTED;
  }
};

const redactUrl = (value: string, keep: Keep): string => (keep === "path" ? withoutQuery(value) : originOf(value));

const redactPath = (value: string, keep: Keep): string => (keep === "path" ? withoutQuery(value) : REDACTED);

// Span names are free text ("GET /path?q", "fetch POST https://host/key"), so
// each whitespace-separated word is treated as a URL or a path on its own.
const redactText = (text: string, keep: Keep): string =>
  text
    .split(" ")
    .map((word) => (ABSOLUTE_URL.test(word) ? redactUrl(word, keep) : withoutQuery(word)))
    .join(" ");

const redactAttribute = (name: string, value: string, keep: Keep): string => {
  if (name === "url.query" || ERROR_TEXT_ATTRIBUTES.has(name)) return REDACTED;
  if (FULL_URL_ATTRIBUTES.has(name)) return redactUrl(value, keep);
  if (PATH_ATTRIBUTES.has(name)) return redactPath(value, keep);
  if (name === "next.span_name") return redactText(value, keep);
  return value;
};

const redactAttributes = (attributes: Attributes, keep: Keep): Attributes =>
  Object.fromEntries(
    Object.entries(attributes).map(([name, value]) => [
      name,
      typeof value === "string" ? redactAttribute(name, value, keep) : value,
    ]),
  );

const redactEvent = (event: TimedEvent, keep: Keep): TimedEvent =>
  event.attributes ? { ...event, attributes: redactAttributes(event.attributes, keep) } : event;

const redactLink = (link: Link, keep: Keep): Link =>
  link.attributes ? { ...link, attributes: redactAttributes(link.attributes, keep) } : link;

const redactSpan = (span: ReadableSpan): ReadableSpan => {
  const keep: Keep = span.kind === SpanKind.SERVER ? "path" : "origin";
  return {
    name: redactText(span.name, keep),
    kind: span.kind,
    spanContext: () => span.spanContext(),
    parentSpanContext: span.parentSpanContext,
    startTime: span.startTime,
    endTime: span.endTime,
    status: { code: span.status.code },
    attributes: redactAttributes(span.attributes, keep),
    links: span.links.map((link) => redactLink(link, keep)),
    events: span.events.map((event) => redactEvent(event, keep)),
    duration: span.duration,
    ended: span.ended,
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
  };
};

export class RedactingSpanExporter implements SpanExporter {
  constructor(private readonly inner: SpanExporter) {}

  export(spans: ReadableSpan[], resultCallback: Parameters<SpanExporter["export"]>[1]): void {
    this.inner.export(spans.map(redactSpan), resultCallback);
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }

  forceFlush(): Promise<void> {
    return this.inner.forceFlush?.() ?? Promise.resolve();
  }
}
