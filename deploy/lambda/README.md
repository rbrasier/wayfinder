# `deploy/lambda`

AWS Lambda entrypoints and a CDK stack for Wayfinder.

**Read [`docs/guides/setup-aws-lambda.md`](../../docs/guides/setup-aws-lambda.md) first.**
This directory is the machinery; that guide is the deployment.

## Why this is not a workspace package

`pnpm-workspace.yaml` globs `apps/*`, `packages/*` and `mocks`. A package under
`apps/` would be pulled into the workspace automatically and would break the
Docker build for **every other provider**: the `Dockerfile` copies each
workspace manifest by name, and a member present in the lockfile but absent from
that COPY list fails `pnpm install --frozen-lockfile`. It would also ship CDK
inside the published image.

So this directory sits outside all three globs, with its own `package.json` and
its own lockfile. See ADR-056 §2 for the full reasoning.

Two consequences follow, and both are obligations rather than conveniences:

- **`deploy` is in `.dockerignore`.** Placement keeps the *dependencies* out of
  the image; that line keeps the *source* out.
- **Nothing at the repo root checks this directory.** `pnpm lint`, `typecheck`
  and `test` are all `turbo run` and cannot see it. The `deploy-lambda` job in
  `.github/workflows/ci.yml` is what catches a handler drifting against
  `container.ts`, and it is required, not optional.

## Layout

```
handlers/
  container.ts          one api container per execution environment
  backend.ts            the application, answering the UI function as a stream
  stream-through-server.ts  passes an answer on as it is written
  api.ts                buildApp(container) behind serverless-express, for webhooks
  tick.ts               shared tick logic — registers the job, then ticks
  tick-extraction.ts    ExtractionWorker.tick()
  tick-scheduler.ts     one scheduler tick, run in the function itself
  tick-retention.ts     RetentionWorker.tick()
  migrate.ts            the ADR-047 migrate command, one-shot
  web.ts                the UI function's entry: signing key first, then OpenNext
  secrets.ts            reads the function's secrets into its environment
  pdf-support.ts        lets pdf.js load without its native library
infra/
  app.ts                    CDK app; every input names existing infrastructure
  wayfinder-lambda-stack.ts functions, schedules, RDS Proxy, CloudFront
  build-web-entry.ts        puts handlers/web.ts beside OpenNext's output
open-next.config.ts         makes the UI function stream its answers
```

Handlers import the repo's own code through relative paths, deliberately: `tsc`
then resolves exactly what the bundler will, so `npm run typecheck` is a real
drift check rather than a formality.

**`web.ts` is only a first step.** It reads the UI's signing key and then loads
OpenNext's server, which reads the environment as it loads. OpenNext builds the
Next.js app from a stock `next build` and emits its own server bundle, which the
stack consumes from
`apps/web/.open-next/server-functions/default`. That is why OpenNext was chosen
over the Lambda Web Adapter, which needs `output: "standalone"` and would change
the web build for every provider.

## Commands

```bash
npm install            # own lockfile; do not run pnpm here
npm run typecheck      # the drift check
npm run lint
npm test               # unit tests + CDK synth assertions
npm run audit          # this lockfile is invisible to scripts/audit-check.sh

npm run build:web      # OpenNext build — required before deploy
npx cdk deploy         # see the guide for the environment it expects
```

Integration tests need a live Postgres with pgvector and are a separate script,
so a bare `npm test` stays infrastructure-free:

```bash
docker run --rm -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=wayfinder_lambda pgvector/pgvector:pg16

DATABASE_URL=postgresql://postgres:postgres@localhost:5432/wayfinder_lambda \
  npm run test:integration
```

They also run the real UI bundle, so run `npm run build:web` first. They do not
skip themselves when the database or the bundle is missing — they fail, which is
the point. There is no separate migration step: the migrate handler *is* the
schema setup, so the deployment's own migration path is what prepares the
database.

## What the checks prove, and what they do not

**Proven here, on every pull request:**

- The handlers compile against the current `container.ts` — the drift check.
- The stack synthesises, and its shape is asserted: response streaming on the
  UI and backend Function URLs, the RDS Proxy, hosted embeddings pinned on every
  function, `MINIO_PATH_STYLE=false`, the schedule expressions, and the CloudFront
  behaviours.
- **Every handler bundles, and every bundle loads** in a new process outside the
  repository. A bundle can build without an error and still fail on its first line.
- **The deployed files run.** Each packaged function is invoked with its secrets
  served by a stand-in for Secrets Manager: migrations apply, the ticks run, the
  backend answers a signed request and refuses an unsigned one, the UI function serves
  a page from a real backend, and a PDF's text is read.
- Each function is given, and may read, exactly the secrets it needs. For the UI
  function that is its signing key and nothing else.
- The handlers run against a real Postgres: the migrate handler applies the full
  schema and is idempotent, both tick handlers register their job and record a
  run in `job_registry`, and the api handler answers a Function URL request
  through Express.

**Not proven here — a real deployment is the only way:**

- Logging in through RDS Proxy, and the security groups and routes that takes.
- Cold-start latency, and whether response streaming survives CloudFront
  end-to-end.
- RDS Proxy behaviour under concurrency, and the connection budget.
- That the always-on SSE service is routed correctly.

The container path remains the tested reference deployment (ADR-056 §1).
