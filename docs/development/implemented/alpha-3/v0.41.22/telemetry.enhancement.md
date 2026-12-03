# OpenTelemetry tracing for web and api (v0.41.22)

## Approved change summary

Brings in the telemetry change set and finishes it. The web app and the api send
traces to any OTLP collector configured through the standard `OTEL_*` variables,
and cut URLs and error text down before anything leaves the process.

- **Start and stop**: tracing starts when `OTEL_EXPORTER_OTLP_ENDPOINT` or
  `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` is set, or `OTEL_TRACES_EXPORTER=console`.
  `OTEL_TRACES_EXPORTER=none` turns it off even with an endpoint set. Traces only;
  no metric or log exporters.
- **Service names**: `wayfinder-web` and `wayfinder-api`, unless
  `OTEL_SERVICE_NAME` is set.
- **Incoming requests** (api through Node http and Express; web through Next.js's
  own server spans) keep their path without the query. The token segment of
  Better Auth's `/api/auth/reset-password/<token>` becomes `[redacted]` in the span
  name, `http.target`, `url.path`, `url.full` and `next.span_name`.
- **Outgoing calls**: every Node fetch — AI providers, A2A agents, n8n, lookup
  sources, identity providers, SIEM, MCP, the scheduler tick — gets a client span
  (undici instrumentation) that keeps only the origin, and a W3C `traceparent`
  header. Outgoing Node http calls are treated the same. This replaces the
  MCP-only `traceContextFetch` wrapper.
- **Errors** keep their type only: exception messages, stacks and the span
  status message are dropped (they can carry SQL parameters or user text).
- **Links**: span-link attributes are redacted like span attributes.
- **Resource**: `service.name` plus `OTEL_RESOURCE_ATTRIBUTES` only. The default
  host and process detectors are off, so the command line, executable path, PID
  and host name are not sent.
- **Shutdown**: the api flushes and stops the SDK before exiting on SIGTERM or
  SIGINT, within 3 seconds. Web flushes on the same signals alongside Next.js's
  own handler, best effort; where nothing else handles the signal, it is raised
  again after the flush so the process still exits.
- **Removed**: the pg instrumentation (the driver is postgres.js, which it never
  saw), the api's own `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_SERVICE_NAME`
  parsing, `@opentelemetry/resources` and `@opentelemetry/semantic-conventions`.
- **Docs**: `.env.example` (switches and what is sent), `setup-aws.md` (ADOT
  collector), `setup-azure.md`.

## Data

None. No migration, seeds, fixtures or JSON keys.

## Tests

- `redacting-span-exporter.test.ts`: path and origin rules, unparseable URLs,
  error text, the reset-token segment in every place it appears, other auth
  paths untouched, link attributes.
- `request-hooks.test.ts`: incoming http keeps the path without query or reset
  token; outgoing http and fetch keep the origin.
- `otel-setup.test.ts`: exporter selection (OTLP, traces endpoint, console, none,
  blank), instrumentations (http, undici, Express only on the api, no pg), env-only
  resource detector, traces only, no start without an exporter, bounded flush,
  signal flush with and without another handler.
- `mcp-sdk-client.test.ts`: every MCP request carries the active trace's
  `traceparent` through the undici instrumentation (fails with it disabled).
- `env.test.ts` (api): `OTEL_*` left to the SDK; URL validation still covered.
- No e2e — covered at the adapter layer.

## Known limitations

- Web's flush on shutdown is best effort: Next.js exits as soon as requests drain,
  which can be before an export to a slow collector finishes.
- Database queries are not traced: postgres.js has no maintained OpenTelemetry
  instrumentation.
- Inside Next.js a fetch gets two client spans, Next's own and undici's; both are
  redacted.
- Incoming paths keep IDs (session, flow, run, document); only the reset-token
  segment is treated as a secret.
- Langfuse traces are not correlated with these.

## Version

0.41.21 → **0.41.22** (PATCH on release/alpha-3: new behaviour, no schema change). `VERSION` and
`package.json` match.
