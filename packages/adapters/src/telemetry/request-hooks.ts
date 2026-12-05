import type { Span } from "@opentelemetry/api";
import type { ClientRequest, IncomingMessage } from "node:http";
import { REDACTED, originOf, withoutQuery } from "./redacting-span-exporter";

// Redacts at span start as well, so a span never holds the full URL in memory.
// The exporter wrapper is what guarantees it: it also reaches the span names
// and attributes Next.js writes, which these hooks never see.
const FULL_URL_ATTRIBUTES = ["http.url", "url.full"];
const PATH_ATTRIBUTES = ["http.target", "url.path"];

const attributesOf = (span: Span): Record<string, unknown> =>
  (span as unknown as { attributes?: Record<string, unknown> }).attributes ?? {};

const isIncoming = (request: ClientRequest | IncomingMessage): request is IncomingMessage =>
  typeof (request as ClientRequest).getHeader !== "function";

const redactedValue = (name: string, value: string, incoming: boolean): string | null => {
  if (name === "url.query") return REDACTED;
  if (FULL_URL_ATTRIBUTES.includes(name)) return incoming ? withoutQuery(value) : originOf(value);
  if (PATH_ATTRIBUTES.includes(name)) return incoming ? withoutQuery(value) : REDACTED;
  return null;
};

const redactSpanUrls = (span: Span, incoming: boolean): void => {
  for (const [name, value] of Object.entries(attributesOf(span))) {
    if (typeof value !== "string") continue;
    const redacted = redactedValue(name, value, incoming);
    if (redacted !== null) span.setAttribute(name, redacted);
  }
};

// Node http: incoming requests keep their path, outgoing ones their origin.
export const redactHttpRequestUrls = (span: Span, request: ClientRequest | IncomingMessage): void =>
  redactSpanUrls(span, isIncoming(request));

// Node fetch (undici) only ever makes outgoing calls.
export const redactUndiciRequestUrls = (span: Span): void => redactSpanUrls(span, false);
