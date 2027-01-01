# Implementation summary — frontend / backend separation (0.42.0)

- **Issue**: #449
- **Version**: MINOR, 0.41.32 → 0.42.0. No migration.
- **Decisions**: ADR-071, ADR-072. **Plan**: `frontend-backend-separation.phase.md`

## What was built

`apps/api` is now the backend, and `apps/web` is only the UI, which reaches it over
HTTP and holds no credential.

- **By default nothing changes for an operator.** `web` starts the backend as a second
  process beside the UI.
- **With `BACKEND_URL` set, `web` is the UI alone.** It refuses to start while it holds
  any of the backend's credentials.
- **The backend answers only a request the UI signed**, and still checks the person's
  session and permissions itself.
- **A contract number says whether a UI and a backend fit together.** If not, pages say
  so and nothing is processed. The build fails when the interface changes without it.
- **A `-ui` image** and `docker-compose.split.yml` for those who want the split.

One commit per stage, so any stage can be undone from the last one back.

## Where things are

| | |
|---|---|
| Backend routes, routers, wiring | `apps/api/src/{http,trpc,lib}` |
| Signed caller, contract number | `packages/shared/src/{ui-caller-token,ui-backend-link,api-contract}.ts` |
| Forwarder, server-side caller | `apps/web/src/lib/{forwarder,server-backend.ts}` |
| Launcher | `apps/web/src/launcher/` |
| Contract check | `pnpm contract:update`, `apps/api/src/contract/`, `validate.sh` |
| Images, split smoke test | `Dockerfile`, `scripts/smoke-split-deployment.sh` |
| Lambda | `deploy/lambda/handlers/{backend,tick-scheduler}.ts`, the stack |

## What was checked

- The browser suite, combined and split. The one failure, `phase-off-system-approval`,
  also fails on `main`.
- On containers built from this `Dockerfile` without its `apt-get` steps: an install
  of 0.41.29 with a user and a flow was upgraded and rolled back on the unchanged
  compose file, keeping both and the session; and `smoke-split-deployment.sh` passes.
- Every packaged Lambda function runs under Node.js, against a real database and a
  stand-in for Secrets Manager. The UI bundle serves a page from a real backend.

## Not checked

- Microsoft Entra, SAML and OIDC sign-in against real providers.
- A real AI provider.
- The UI and backend on two machines with a load balancer between them.
- A deployment to AWS Lambda.

## Known limitations

- `web` uses about 150 MB more memory than before, with two processes.
- A UI that has been broken into can still see and alter what its users send through
  it. The split keeps the credentials and the database out of reach, and no more.
- The two backend containers stay separate, wiring some services twice, as before.

## Differences from the plan

- The two backend containers were not merged. Nothing needed it.
- The UI takes the router's types from source instead of a generated bundle.
- A failed background promise is recorded and does not end the backend. An uncaught
  exception does.
- The UI writes its own crashes to its console, not the admin error log.
- A public `user.viewer` query was added, so an expired session is not logged as an
  error on every visit.
- The Lambda event stream service runs the full image, not the backend alone.

## Possible future work

Not planned, and nothing here depends on them. The reporter of #449 confirmed that the
split meets their operational need, and that neither of these holds it up.

- **Mutual TLS between the UI and the backend.** The reporter would welcome it, and
  prefers a zero-trust approach. A signed request already proves that a Wayfinder UI is
  calling. Mutual TLS would add a second proof, so that a leaked `UI_BACKEND_SECRET`
  is useless without a certificate, and would prove the backend to the UI. It would not
  help against someone who has taken over the UI server, which would hold both.
  Two routes:
  - *In front of Wayfinder*, with a proxy or service mesh beside each half. The signature
    covers the method and path but not the host, so this should work today. It has not
    been tried.
  - *Built in*, as an option: the UI presents a client certificate and the backend serves
    TLS and checks it. Neither is possible now. It should stay optional, because several
    supported platforms make certificates hard to set up (ADR-071).
- **The UI on a CDN or managed frontend service.** The reporter is content with a
  container. Pages are rendered on a server for each visitor, so a CDN could take over
  only the static files without a larger change.

## Browser tests

No new spec. The existing ones cover sign-in, streaming, uploads and navigation, and
now run through the separated processes. The launcher, forwarder, caller check and
contract are covered by unit tests, and the containers by the smoke test.
