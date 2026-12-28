# Phase — Frontend / Backend Separation

- **Status**: Awaiting review (`/doc-review`). Planning only: neither the build nor
  the merge is approved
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
| `app/api/**/route.ts` (31 files, including 6 test-only and 1 dev-only) | `apps/api/src/http/` |
| `lib/container*.ts`, `lib/env.ts` | merged into `apps/api/src/container*` and `env.ts` |
| `lib/automation`, `lib/scheduler`, server-side `lib/chat` | `apps/api/src/` |
| `lib/setup-link.ts`, startup seeding | `apps/api` startup |
| Components, pages, `trpc/`, browser-side `lib/` | stay |
| Pure helpers used by both, e.g. `admin-areas`, `public-branding`, `template-annotation` | `packages/shared`, or `packages/domain` if they are business rules |

Sizes on 0.41.29, excluding `.test.ts` files: `server/` about 7,500 lines, `lib/`
about 8,800 (part of which stays), `app/api/` about 4,900.

The merge of the two containers is the riskiest part of the move. `apps/web`'s is
797 lines and `apps/api`'s is 414, and they wire some of the same services
differently. Each difference is listed and resolved deliberately.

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
last two live under `load/` or a test folder and are deleted at stage 3.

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

---

## Stage 2 — Trust and contract

- Service token: signing in `apps/web`, verification middleware in `apps/api`.
- `API_CONTRACT` in `packages/shared`, checked in the forwarder and the backend.
- Fingerprint generator, committed output, and a `validate.sh` / CI check.
- "Backend unavailable" and "Versions don't match" pages, and the refresh prompt.

**Tests:** token expired, wrong key, wrong path, missing, malformed; the exemption
list is exactly two entries; mismatch runs no handler; the fingerprint changes when
a nested domain type changes, and does not when a comment or component does.

---

## Stage 3 — Move the backend

In this order, one commit each, with the suite passing after every one:

1. Shared helpers out of `apps/web/src/lib`.
2. Containers and environment merged.
3. tRPC routers.
4. Document, flow, synthesise, approval and branding routes.
5. Sign-in, impersonation and signing callback.
6. Chat, uploads and events (completing stage 1).
7. Flow triggers, scheduler tick, automation.
8. Test-only and dev-only routes, keeping their existing production guards.

Moves are kept separate from edits, so review and forward-merges can follow renames.

Also in this stage: per-route body limits (the existing 1 MB JSON parser must not
read application bodies first), no permissive CORS on application routes, exit on
uncaught errors after logging, and shutdown that closes event streams and lets
running turns finish up to a deadline.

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
| The two containers wire a service differently | Differences listed and resolved in stage 3, step 2 |
| `alpha-3` fixes conflict with moved files | Pure-move commits; merge just after a forward-merge |
| Combined and split drift apart | One HTTP code path; both tested in CI |
| Lambda installs break on upgrade | Called out in the release notes and guide |
| The split is oversold as security | The guides state what a compromised UI can still do |
