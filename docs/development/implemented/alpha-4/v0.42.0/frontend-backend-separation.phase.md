# Phase — Frontend / Backend Separation

- **Status**: In progress. Stage 1 proved, and the maintainer gave the "go" for stages
  2–5 on 2026-12-28, as one commit per stage. The merge is not approved
- **Date**: 2026-12-28
- **Target version**: 0.41.29 → **0.42.0** (MINOR), base branch `main`, release line
  `alpha-4`. If `main` has reached 0.42.0 first, take the next MINOR
- **Origin**: issue #449
- **PRD**: [`frontend-backend-separation.prd.md`](../prd/frontend-backend-separation.prd.md)
- **ADRs**: [071](../adr/071-separate-ui-and-backend-processes.adr.md),
  [072](../adr/072-api-contract-number.adr.md)
- **Database**: none. No migration, no `-- data-impact:` declaration

---

## How this phase is run

All stages land on one feature branch and merge to `main` together, or not at all.
Nothing reaches `main` early, so stopping costs only the work done so far. The suite
passes at the end of every stage. The version is bumped once, in stage 5.

Tests are written before the code they cover. Browser specs are added only where
`docs/guides/e2e-test-policy.md` allows; the existing specs are the main regression
net, and run in both modes from stage 4.

---

## What moves

| Today in `apps/web/src` | Goes to |
| --- | --- |
| `server/` (tRPC routers, context, gates) | `apps/api/src/trpc/` |
| `app/api/**/route.ts` (31 files, including 6 test-only and 1 dev-only) | `apps/api/src/http/routes/`, with the same folder names |
| `lib/container*.ts`, `lib/env.ts` | `apps/api/src/lib/`, beside the worker's own container |
| `lib/automation`, `lib/scheduler`, server-side `lib/chat` | `apps/api/src/lib/` |
| `lib/setup-link.ts`, startup seeding | `apps/api` startup |
| Components, pages, `trpc/`, browser-side `lib/` | stay |
| Pure helpers used by both, e.g. `admin-areas`, `public-branding`, `template-annotation` | `packages/shared`, or `packages/domain` if they are business rules |

Sizes on 0.41.29, excluding `.test.ts` files: `server/` about 7,500 lines, `lib/`
about 8,800 (part of which stays), `app/api/` about 4,900.

**The two containers were not merged.** The plan was to merge them, and called it the
riskiest part of the move, because they wire some of the same services differently.
Nothing needed it: `lib/container.ts` moved unchanged and serves the application, and
`container.ts` still serves the workers, health and webhooks. A process that does both
opens both connection pools, which is the total an install opens today. Merging them
is worth doing on its own, where a difference in behaviour would be easy to see.

---

## Stage 1 — Proof, then stop/go

**Nothing moves in this stage.** Chat streaming and sign-in each need nearly the
whole web container, so moving only those routes would mean doing most of stage 3
before the decision it is meant to inform. Instead, build the two pieces that carry
the risk and point them at the existing code where it is:

- the **forwarder**, a route handler in `apps/web`;
- the **Express adapter** for web-standard handlers, in `apps/api`;
- a **proof backend**, not shipped, which mounts the existing route files from
  `apps/web/src/app/api` on Express through the adapter;
- a **proof UI**, not shipped: the smallest server that runs the real forwarder in
  the pinned Next.js version.

The first two are production code with unit tests, and stages 2 and 3 use them. The
last two live in `apps/api/proof` and `apps/web/proof`, and are deleted at stage 3.

**Prove, with the UI and backend as separate processes:**

1. Chat tokens arrive as they are produced; a turn survives 60 seconds of silence
   and a total length of 5 minutes.
2. A 25 MB upload arrives byte-identical.
3. Closing a tab ends its event-stream subscription and its database listener use,
   while a started chat turn still completes.
4. Sign-in redirects stay on the public origin, and visitor address and certificate
   headers cannot be forged by a visitor.
5. Malformed headers, including invalid token and percent-encoding, never end the
   backend process.

**Measure** against 0.41.29: the cost the forwarder adds to one tRPC call,
to the first streamed byte and to a large upload; and the memory of each process.
Page timings that depend on the HTTP tRPC caller are estimated from the per-call
cost, and measured for real in stage 4.

**Also establish** that the router's declaration bundle can be generated, both for
the UI's types and for the ADR-072 fingerprint.

> **Stop/go.** The maintainer reviews the results and agrees a latency and memory
> budget before stage 2. If any proof fails or the cost is too high, stop, and
> either close #449 or reconsider the single-app, two-role alternative in ADR-071.
> No later stage starts without an explicit "go".

### Results (2026-12-28, on 0.41.29)

All 15 checks in `apps/api/proof/run.mjs` pass, running the existing route files,
unmodified, in a separate process behind the forwarder.

| To prove | Result |
| --- | --- |
| 1. Streaming | A chat turn streams through the UI with the same timing as direct. Streams survive 65 silent seconds and run past 5 minutes. An answer that takes 65 seconds to start arrives |
| 2. Uploads | 25 MB arrives byte-identical; a real document upload is stored |
| 3. Closed tabs | Event subscriptions end; a started turn still finishes and is saved |
| 4. Sign-in | Password and certificate sign-in work and return to the public address. Forged certificate headers are refused from both directions |
| 5. Malformed requests | 20 across both processes; the backend never exits |

As a control, Next's own `rewrites()` proxy failed a 40-second answer at 30.04
seconds, which confirms why it is not used.

| Median, one machine | Today | Direct to backend | Through the UI |
| --- | --- | --- | --- |
| One tRPC call | 2.8 ms | 1.4–1.6 ms | 3.1–3.4 ms |
| First streamed byte | not measured | 0.7 ms | 2.0–2.2 ms |
| 25 MB upload | not measured | 72–76 ms | 91–124 ms |

Pages take 13–35 ms today. The forwarder adds about 2 ms per call here, plus the
real network distance between the tiers in split mode, once for each call a page
makes in sequence.

**Memory is not settled.** Today's process uses about 640 MB after serving pages. The
proof's two processes used 235–262 MB and 177–198 MB, but its UI serves no pages. A
cautious planning figure for the combined container is today's plus 260 MB, about
900 MB. Stage 4 measures it.

**Contract fingerprint works.** A compiler-based prototype expanded all 296 procedures
in under 5 seconds. It ignored an added comment and changed when a field was added to
`Flow`, a nested domain type.

**What this did not prove**

- Entra, SAML and OIDC sign-in were not run. They need an identity provider; the
  existing browser specs cover them from stage 4.
- The caller check was a fixed test secret, not the signed token of stage 2.
- The AI provider was the scripted stand-in, slowed to 100 ms a step.
- Both processes ran on one machine, with no load balancer between them.

**Work this added to later stages**

- Stage 2: decide what the forwarder answers to methods Next cannot represent. `TRACE`
  gives 500 today.
- Stage 2: invalid percent-encoding in a path is refused by Express before the route
  runs. Its error handler must answer 400, not the 500 the current `apps/api` one gives.
- Stage 3: the router's type declarations generate, but 13 exported helpers (the
  container and the procedure builders) need explicit types first.
- Stage 3: `pdf-parse` resolves in `apps/web` only when started through `pnpm`. The
  combined launcher must keep that, or the backend must be a bundle, as `apps/api` is.

---

## Stage 2 — Trust and contract

- Service token: signing in `apps/web`, verification middleware in `apps/api`.
- `API_CONTRACT` in `packages/shared`, checked in the forwarder and the backend.
- Fingerprint generator, committed output, and a `validate.sh` / CI check.
- "Backend unavailable" and "Versions don't match" pages, and the refresh prompt.

**Settled while building:**

- `TRACE` stays as it is. Next refuses it before any route code runs, so the forwarder
  cannot improve the answer, and the process survives.
- Links and the session event stream carry no contract number, because browsers do not
  let a page add headers to them. Every `fetch` the UI makes does.
- The fingerprint covers the address and methods of the plain routes, and the shapes of
  the chat stream, but not the response bodies of the other plain routes, which have no
  declared type (ADR-072 §3).

**Tests:** token expired, wrong key, wrong path, missing, malformed; the exemption
list is exactly two entries; mismatch runs no handler; the fingerprint changes when
a nested domain type changes, and does not when a comment or component does.

---

## Stage 3 — Move the backend

In one commit for the whole stage, so that a stage can be undone alone: shared
helpers, container and environment, tRPC routers, every route, and the test-only and
dev-only routes with their existing production guards. Files keep their names, so
review and forward-merges can follow the renames.

`apps/web` still serves everything itself at the end of this stage, in process, by
re-exporting the moved routes. Stage 4 replaces that with the forwarder.

Also in this stage: per-route body limits (the existing 1 MB JSON parser must not
read application bodies first), no permissive CORS on application routes, exit on
uncaught errors after logging, and shutdown that closes event streams and lets
running turns finish up to a deadline.

**Settled while building:**

- An uncaught exception ends the backend. An unhandled rejection is recorded and does
  not, as today: one failed background promise should not end every open turn.
- The per-route body limits already existed inside the routes and moved with them.
- In a split deployment the scheduler calls its own process, on loopback, with a signed
  request. `SCHEDULER_TICK_URL` still overrides that.
- Types: the UI imports the router's type straight from `apps/api` source. No
  declaration bundle is generated, so there is nothing to go stale.

---

## Stage 4 — Make `web` UI only

- Replace the in-process tRPC caller with an HTTP caller that forwards the session
  and impersonation cookies. The impersonation cookie must be included, or an admin
  viewing as another user would see their own data (ADR-059, impersonation).
- Replace the two direct `getContainer()` calls for branding in the root and sign-in
  layouts. If the backend is down, render the default brand and the error page.
- Remove `@wayfinder/adapters`, database and AI dependencies from `apps/web`, except
  the `@wayfinder/adapters/telemetry` entry point that `instrumentation.ts` uses, and
  add the ESLint rule. `ApiPagingStyle` moves to `packages/domain`.
- `web` stops running migrations at start in split mode; it has no database.
- `GET /healthz` on the UI reports only that the UI process is up, so a load balancer
  does not remove healthy UI servers while the backend restarts.
- The launcher for combined mode, and the credential refusal for split mode.
- `restart.sh` and `pnpm dev` start both halves with no new steps.
- Run the existing browser suite in both modes.

**Settled while building:**

- A page asks the backend who is viewing it through one new public query,
  `user.viewer`. It answers "nobody" for an expired session, which would otherwise be
  written to the admin error log on every visit.
- A backend that rejects the UI's signature says so ("Backend refused the
  connection"), and the message names `UI_BACKEND_SECRET`. Without it, a mistyped
  secret looks like everyone being signed out.
- The credential check also runs when Next.js itself starts, for hosts such as Lambda
  that do not use the launcher.
- The UI process no longer writes its own crashes to the admin error log, because it
  has no database. They go to its console output.
- In `pnpm dev` the backend restarts when its source changes.

**Measured** against `main` on the same machine and data (30 requests each, median):

| | `main` | Combined |
| --- | --- | --- |
| `/chats`, first byte / complete | 14 / 23 ms | 12 / 18 ms |
| `/flows` | 12 / 19 ms | 11 / 16 ms |
| `/admin/users` | 11 / 18 ms | 11 / 15 ms |
| `/login` | 9 / 12 ms | 8 / 10 ms |
| `user.me` through `/api/trpc` | 3.4 ms | 3.4 ms |
| Memory after those requests | 472 MB | 621 MB |

The browser suite gives the same result in both modes as on `main`: one test fails on
all three (`phase-off-system-approval`, "recording it advances the session").

**Tests:** launcher exits when either child does; the refusal list covers every
secret in the backend schema; prefetching under impersonation returns the simulated
user's data.

---

## Stage 5 — Ship it

- **Images:** a `-ui` target in the `Dockerfile`; published and scanned with the
  full image.
- **Compose:** `docker-compose.prod.yml` keeps its services and environment. A new
  `docker-compose.split.yml` publishes only the UI, on separate networks.
- **CI:** smoke tests for the unmodified 0.41.x compose file on the new image, the
  split file, and a deliberately mismatched pair.
- **Lambda:** the backend becomes its own streaming function, the event stream
  service runs the backend, and scheduled ticks call the backend directly.
- **Guides:** `architecture.md`, `upgrading.md`, `setup-aws.md`, `setup-azure.md`,
  `setup-railway.md`, `setup-aws-lambda.md`. The certificate trust folder is mounted
  on the backend in split mode, and stays on `web` in combined mode.
- **Rules:** `CLAUDE.md` import rules, checks in `validate.sh` that name
  `apps/web` paths, and the PR template's contract question.
- **ADRs:** mark 071 and 072 Accepted; note the change on 046, 012 and 056.
- **Version:** bump `VERSION` and `package.json` to 0.42.0, and move this doc to
  `implemented/alpha-4/v0.42.0/`.

**Settled while building:**

- The Lambda event stream service keeps running the full image, not the backend alone:
  CloudFront sends it browsers' requests directly, and a bare backend answers only a UI.
- The scheduler tick on Lambda is a function that runs the endpoint's code itself.
- `docker-compose.prod.yml` is unchanged, so the existing stack smoke test *is* the
  0.41.x compose test. It now also checks that both services stop when asked.
- The image starts `node` directly. A package manager in between does not reliably pass on the
  stop signal.
- Lambda faults found here (no bundle could load, and the UI did not stream) were fixed
  on `alpha-3` in 0.41.30, along with reading secrets, and merged back in. The split
  follows that fix: each function reads its own secrets as it starts, and the UI
  function may read only its signing key.

---

## Before merging

A second go/no-go, separate from the one after stage 1:

- [ ] Every acceptance criterion in the PRD §10 passes.
- [ ] `./validate.sh` passes.
- [ ] Latency and memory are within the budget agreed at stage 1.
- [ ] An install from the 0.41.x compose file, with data, has been upgraded and
      rolled back.
- [ ] The maintainer has decided when to merge relative to outstanding `alpha-3`
      fixes. Merging just after a forward-merge keeps conflicts smallest.

**Rolling back** is redeploying the previous image. There is no schema change, and
sessions, stored files and encrypted settings are unaffected.

---

## Risks

| Risk | Handling |
| --- | --- |
| Streaming, uploads or sign-in regress | Proved in stage 1, before anything else moves |
| The two containers wire a service differently | They stay separate, as they are today |
| `alpha-3` fixes conflict with moved files | Pure-move commits; merge just after a forward-merge |
| Combined and split drift apart | One HTTP code path; both tested in CI |
| Lambda installs break on upgrade | Called out in the release notes and guide |
| The split is oversold as security | The guides state what a compromised UI can still do |
