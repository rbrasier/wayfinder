# PRD — Frontend / Backend Separation

- **Status**: Built in 0.42.0; the merge is the maintainer's decision
- **Date**: 2026-12-28
- **Author**: rbrasier
- **Target version**: 0.42.0 (bump: MINOR — new deployment capability; no schema change). Release line `alpha-4`, base branch `main`
- **Origin**: issue #449

## 1. Problem

The process that faces the internet is also the backend. `apps/web` holds the
database connection, `SETTINGS_ENCRYPTION_KEY`, `BETTER_AUTH_SECRET`, the object
storage credentials and any AI provider keys set in the environment. Anyone who
compromises that server gets all of them, and with them all the data.

`apps/api` looks like the backend but serves only a health check and incoming
webhooks, and runs the workers. An operator whose security policy forbids
credentials in the public tier cannot deploy Wayfinder today.

## 2. Users / Personas

- **Security-led platform engineer** (primary) — self-hosts Wayfinder and must
  keep data and provider credentials out of the internet-facing tier.
- **Existing operator** — runs the current containers and wants to upgrade
  without changing their deployment.
- **Maintainer** — must not ship two halves that silently disagree.

## 3. Goals

- An operator can expose a UI server whose environment contains no database,
  encryption, sign-in, storage, mail or AI provider credential.
- An existing container install upgrades to 0.42.0 with no change to its
  environment, commands, ports or volumes.
- An incompatible UI and backend refuse to work together, and say why.
- A UI-only fix can be deployed without restarting the backend or interrupting a
  chat turn that is in progress.
- Sign-in, uploads, downloads and streamed chat behave as they do today in both
  deployment modes.

## 4. Non-goals

- Hosting the UI on a CDN or managed frontend service.
- Redis, a job queue or multiple backend instances
  (`scaling-new-infrastructure.phase.md`).
- A supported public API. The API remains internal to Wayfinder.
- Changes to roles, permissions or the user interface beyond §7.

## 5. Key entities

No domain entities are added or changed. The concepts below are deployment
configuration and transport.

| Concept | Lives in | New / existing | Notes |
| --- | --- | --- | --- |
| API contract number | `packages/shared` | new | ADR-072 |
| UI service token | `packages/shared` (claims schema), both apps | new | ADR-071 §4 |
| Forwarder | `apps/web` | new | ADR-071 §3 |
| Backend request handlers | `apps/api` | moved from `apps/web` | ADR-071 §1 |

## 6. User stories

1. As a platform engineer, I can run the UI in a public network and the backend
   in a private one, so that the public server holds no data credentials.
2. As a platform engineer, I am stopped at startup, with the variable named, if I
   give the UI-only server a backend credential by mistake.
3. As an existing operator, I can upgrade the image tag and change nothing else.
4. As an operator, I see which contract each half has when they do not match, so
   I know which one to upgrade.
5. As a user with an old tab open after an upgrade, I am asked to refresh rather
   than shown an unexplained error, and what I typed is not discarded for me.
6. As a maintainer, I cannot merge an API change that forgets to declare itself.

## 7. Pages / surfaces affected

- All existing pages and addresses are unchanged. The browser still calls the UI
  origin only.
- New error state — **Backend unavailable**: the UI is up and the backend cannot
  be reached.
- New error state — **Versions don't match**: names both contract numbers.
- New prompt — **Refresh to continue**: the open tab is older than the UI server.
  It never reloads the page by itself.
- `GET /healthz` on the UI (new) — whether the UI process is up; no detail.
- `apps/api` gains the tRPC endpoint and the application routes now under
  `apps/web/src/app/api`. `/health` and `/v1/webhooks` keep their addresses.
- tRPC: no procedure is added, removed or renamed.

## 8. Database changes

None.

## 9. Architectural decisions

- [ADR-071](../adr/071-separate-ui-and-backend-processes.adr.md) (new) — the
  split, the two deployment modes and the trust between the halves. Partly
  supersedes ADR-046; amends how ADR-012 and ADR-056 are carried out.
- [ADR-072](../adr/072-api-contract-number.adr.md) (new) — the contract number.
- ADR-001 (hexagonal architecture) — `domain` and `application` are untouched.

## 10. Acceptance criteria

**Credentials**
- [ ] The UI-only container serves the application with none of the variables in
      ADR-071 §2 set.
- [ ] With `BACKEND_URL` and any one of those variables set, `web` exits non-zero
      and names the variable, never its value.
- [ ] The UI-only image contains no backend bundle, and no `packages/adapters` code
      other than the telemetry entry point.

**Trust**
- [ ] A backend request with a missing, expired, malformed or wrongly signed token
      gets 401, and the process keeps serving. `/v1/webhooks` and `/health` are
      the only exemptions.
- [ ] A valid service token without a user session grants no more than an
      anonymous visitor has today.
- [ ] Visitor address and `x-ssl-client-*` headers sent directly to the backend
      without a valid token have no effect.

**Behaviour in both modes**
- [ ] The first chat token reaches the browser before the turn has finished, and a
      turn with no output for more than 30 seconds, or longer than 60 seconds in
      total, completes.
- [ ] A file at the current upload limit arrives byte-identical.
- [ ] Password, Entra, SAML/OIDC and certificate sign-in redirect only to
      the public origin.
- [ ] Closing a tab releases its event-stream subscription. A chat turn that has
      started still finishes and is saved, as today.
- [ ] With event streams open, the backend exits within 30 seconds of `SIGTERM`.
- [ ] After an uncaught exception the backend exits non-zero, so the platform
      restarts it.

**Compatibility**
- [ ] The 0.41.x `docker-compose.prod.yml` and `.env` start 0.42.0 unmodified.
- [ ] A UI and backend with different contract numbers show "Versions don't match"
      and perform no reads or writes.
- [ ] Changing a procedure's or route's inputs or outputs without a new contract
      number fails CI. A change to a component does not.
- [ ] Redeploying only the UI leaves the backend process running, and a turn in
      progress is present in full once the user reconnects.

**Operations**
- [ ] CI smoke-tests the combined and split deployments.
- [ ] The Lambda stack deploys as split, and its guide lists the upgrade steps.

## 11. Out of scope / future work

- UI on a CDN or managed service.
- Accepting a range of contract numbers, for upgrades with no interruption.
- Moving detached background work out of the request process.

## 12. Risks / open questions

- **Size and regressions.** The move touches sign-in, streaming and uploads. The
  phase has a stop/go point after a small proof, before anything moves.
- **Residual exposure.** A compromised UI server can still act through the
  requests of users who are signed in, and holds the service token key. The split
  protects credentials and bulk data access; it does not make the UI tier safe to
  lose.
- **Page latency.** Server-rendered pages gain a network call. Stage 1 measures it.
- **Conflicts with `release/alpha-3`.** Forward-merges will conflict with moved
  files for as long as that line takes fixes.
- **Settled:** the reporter has no specific policy to meet, and says the plan meets
  their operational need. They would welcome mutual TLS between the tiers but do not
  require it, and do not need a CDN. Both are recorded as possible future work in the
  0.42.0 implementation summary.
- **Open:** is the added latency acceptable? A budget is agreed at the stop/go
  point, from measured numbers.
