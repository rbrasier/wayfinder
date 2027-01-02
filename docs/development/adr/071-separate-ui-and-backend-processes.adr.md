# ADR-071 — The Backend Lives in `apps/api`; the UI Holds No Credentials

- **Status**: Accepted (scoped by `frontend-backend-separation.prd.md`)
- **Date**: 2026-12-28
- **Builds on**: ADR-001 (hexagonal architecture), ADR-047 (migrations as an
  explicit command)
- **Partly supersedes**: ADR-046 §1 — "one image" stops being the
  only artefact. The full image remains the default
- **Amends**: ADR-012 (server-side prefetching keeps its pattern but
  calls the backend over HTTP), ADR-056 (Lambda becomes a split deployment)

## Context

`apps/web` is both the UI and the backend. Its container builds every repository
and adapter, so the internet-facing process holds every credential Wayfinder has.
`apps/api` serves only health and webhooks, and runs the workers.

ADR-046 chose one image for both processes because "both read the same
`packages/domain` entities and the same database", so a version skew would be a
silent failure. ADR-046 is still marked Proposed. Its reasoning holds for two
processes that share a database. It does not hold for a UI with no database
access: there, skew is a disagreement about an HTTP contract, which can be
detected and refused (ADR-072).

About 30 server-rendered pages and layouts call the backend in-process, either
through the tRPC server caller or `getContainer()`. Any split has to turn those
into network calls.

## Decision

### 1. The backend moves to `apps/api`; `apps/web` becomes UI only

The tRPC routers, the application routes, sign-in, chat streaming, the event
stream, the scheduler tick and the web container move to `apps/api`.
`apps/web` keeps pages, components and browser code. It may import
`@wayfinder/shared` and `@wayfinder/domain`, and pure functions from
`@wayfinder/application`, but **not** `@wayfinder/adapters`. ESLint enforces this. The one exception is
`@wayfinder/adapters/telemetry`, which exports traces and reads no credential store.

Routes move as they are: functions from a web-standard `Request` to a `Response`.
One adapter mounts them on Express. Rewriting them as Express handlers would
change every route's behaviour at the same moment as its location.

The UI needs the router's *type*. It imports it from `apps/api` source with
`import type`, which the compiler erases, so no backend module enters the UI build.
ESLint refuses any other import from `apps/api`.

### 2. One code path, two deployment modes

| Mode | Selected by | What `web` runs |
| --- | --- | --- |
| Combined (default) | `BACKEND_URL` unset | The UI, plus the backend as a child process on loopback |
| Split | `BACKEND_URL` set | The UI only |

The UI always reaches the backend over HTTP. The modes differ in where the
backend is, not in how the code behaves, so there is no second in-process path to
keep working.

In combined mode the launcher generates the service token key at each start. If
either process exits, the launcher exits too, so the platform restarts both. The
child does not run the workers; the `api` container still does.

The `api` command serves the application routes only when `UI_BACKEND_SECRET` is
set. Without it the routes are not mounted and `api` requires no new variable, so
an existing install's `api` container behaves exactly as it does now.

In split mode `web` refuses to start if any backend credential is present:
`DATABASE_URL`, `DATABASE_LISTEN_URL`, `SETTINGS_ENCRYPTION_KEY`,
`BETTER_AUTH_SECRET`, `SCHEDULER_TICK_SECRET`, `SETUP_TOKEN`,
`N8N_WEBHOOK_SECRET`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `SMTP_PASS`,
`ENTRA_CLIENT_SECRET`, `M365_CLIENT_SECRET`, `LANGFUSE_SECRET_KEY`,
`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `MISTRAL_API_KEY`,
`AWS_BEDROCK_ACCESS_KEY_ID` and `AWS_BEDROCK_SECRET_ACCESS_KEY`. A warning would
be ignored, and the point of the mode is that these are absent. A test compares
the list with the backend's environment schema, so a new secret cannot be missed.

### 3. The browser talks only to the UI, through a purpose-built forwarder

Addresses, cookies and origin stay as they are. Next.js `rewrites()` is not used:
in the pinned version (15.5.29) its proxy times out after 30 seconds by default,
and request bodies buffered for middleware are cut at 10 MB by default. Both match
failures seen in the reporter's prototype.

The forwarder is a streaming catch-all route handler that:

- streams both directions without buffering, and applies no total time limit. Node's
  `fetch` gives up after 300 seconds without data by default, so the idle limit is
  set explicitly rather than inherited;
- passes on cancellation, so a closed tab closes its event stream;
- passes `Set-Cookie` and redirects through unchanged;
- preserves the visitor's original address and certificate headers in dedicated
  headers, which the backend restores only after verifying the token, so a load
  balancer between the tiers cannot alter them;
- does not forward `/api/internal/*` in split mode.

Handlers build absolute URLs from the configured public origin, never from the
request URL, which is now an internal address.

A started chat turn is not cancelled when the browser disconnects. Turns finish
and are saved today, and that is kept.

### 4. The backend trusts only a signed caller, and still checks the user

Every request carries a token signed with `UI_BACKEND_SECRET` (HMAC-SHA-256),
valid for 60 seconds and bound to the method, path and contract number. It is
checked when a request starts, so it does not end a long stream. Signing uses an
established library, chosen at build time, not hand-written code.

The token answers "is this a Wayfinder service?" and nothing else. Session,
permission and tenancy checks run in the backend exactly as now. Exempt:
`/v1/webhooks`, which has its own signature check, and `/health`, whose response
is unchanged: it reports whether Postgres and the other services are reachable, and
platform health checks already depend on it. The `api` scheduler signs its own tick calls.

The application routes do not inherit the permissive `cors()` that
`apps/api/src/app.ts` applies to everything today.

### 5. Two published artefacts from one build

The full image remains the default and can run every command. A smaller
`:<version>-ui` image holds only the UI. Both are built from the same commit and
published under the same version by the same job.

## Consequences

- The public tier can hold one secret, the service token key, which is useless
  without network access to the backend.
- A compromised UI can still act through signed-in users' requests. Operators are
  told this plainly.
- Every page load gains a network hop; on loopback in combined mode.
- **Lambda installs must change.** Lambda cannot run a child process alongside the
  UI in this way, so that stack becomes split. This replaces the ADR-056 topology of
  one web function holding every credential; its rule that the container path wins
  when the two disagree still stands. This is the one topology whose
  operators have work to do on upgrade.
- Combined and split must both be smoke-tested in CI.
- `web` in combined mode runs two Node processes and needs more memory. Stage 1
  measures how much, and `upgrading.md` states it.

- **The session event stream on Lambda still needs an always-on container**, and that
  container runs the full image in combined mode. CloudFront sends it browsers' requests
  directly, and only a UI can sign a request to a bare backend.

## Alternatives considered

- **One Next.js app started in a `ui` or `backend` role.** Much less code moves,
  and it gives the same credential isolation. Not chosen: backend code would still
  ship in the public image and `apps/api` would remain a misleading name. It is
  the fallback if the stop/go point fails.
- **Replace the combined deployment.** Rejected: every install would have to
  change for a benefit only some need.
- **The browser calls the backend directly.** Rejected: it makes the backend
  public again, and adds cross-origin cookies to every sign-in method.
- **An asymmetric service token.** Rejected for now: it stops a compromised
  *backend* from forging UI calls, which gains an attacker nothing.
- **Mutual TLS as the only check.** Rejected as a requirement: hard to set up on
  several supported platforms. Operators can add it in front.
