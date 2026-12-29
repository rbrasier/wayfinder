# Bug fix — AWS Lambda deployment can't start or connect to its database

Source: maintainer report. No GitHub issue. Severity: major.
Base: `release/alpha-3`. Version: PATCH, 0.41.29 → 0.41.30.

## Symptom

`deploy/lambda` synthesised and deployed, but nothing on it could run. Container images
were not affected.

## Root causes

Each was reproduced against the stack's own output before it was fixed.

| # | Cause | In the report |
|---|---|---|
| 1 | The api, extraction, MCP and retention bundles threw `DOMMatrix is not defined` on import: `pdf-parse` was imported at the top of the document extractor, and pdf.js takes that class from a native library the bundles lack. Behind it, inlined CommonJS dependencies called a `require` that ESM bundles do not have | yes |
| 2 | Nothing read the secrets. The functions held ARNs and permissions, and no code used them | yes |
| 3 | The proxy's `DATABASE_URL` had no login | yes |
| 4 | OpenNext's default wrapper collects the whole answer | yes |
| 5 | The bundles lacked pdf.js's worker file | yes |
| 6 | The web bundle lacked `pdf-parse` and `pdfjs-dist` altogether. `next.config.ts` makes them webpack externals, which Next.js does not trace, so `/login` answered 500 from the instrumentation hook | no |
| 7 | The migrate bundle lacked the generated SQL, so it failed with `Could not locate the generated migrations` | no |
| 8 | The web function had no permission to read the `LISTEN` secret or the scheduler secret, so code for 2 would still have failed | no |
| 9 | Migrations needed an undocumented `url` field in the database secret, and the guide never said to open the database's security group to the stack | no |

The synth tests missed these because they checked that bundles build, not that they load,
and the integration tests ran the handlers' source, where every file is present.

## Fix

- **Secrets** (`handlers/secrets.ts`): each function reads its secrets from Secrets Manager
  as it starts, and fails naming the variable if it cannot. Values are not put in the
  functions' configuration, where anyone able to view a function could read them. The stack
  sets each ARN and its permission together. Only the web function gets the `LISTEN` and
  scheduler secrets; migrate gets only the database's.
- **Database login**: `DATABASE_URL` is built from the secret's `username` and `password`
  and the stack's `DATABASE_HOST` — the proxy, or the instance for migrate.
- **Web function** (`handlers/web.ts`): reads the secrets, then loads OpenNext's server.
  `npm run build:web` builds both.
- **Bundles**: a `require` banner; the PDF worker and the migrations copied in; the PDF
  libraries installed into the OpenNext output at the workspace's versions.
- **PDFs**: `pdf-parse` loads only when a PDF is read, in every deployment. On Lambda,
  `handlers/pdf-support.ts` supplies an empty `DOMMatrix`, because only drawing uses it.
- **Streaming**: `open-next.config.ts` selects `aws-lambda-streaming`.

The `require` banner, the later import, the streaming setting and the shape of the
bundle-loading test come from #453.

## Regression tests

- `infra/wayfinder-lambda-stack.test.ts` loads every packaged function in a new process
  outside the repository, reads a PDF beside the deployed files, and asserts each
  function's exact secrets and permissions.
- `handlers/packaged-handlers.integration.test.ts` invokes each packaged function.
- `handlers/web-bundle.integration.test.ts` runs the real OpenNext output: a page, the
  runtime's response stream, secrets, a PDF. CI now builds it first.
- `handlers/secrets.test.ts`, and a PDF text test for the shared extractor.

**E2E:** none. These are packaging faults, which the tests above run directly.

## Checked by hand

With the packaged files, a stand-in for Secrets Manager and a TLS Postgres: migrate and web
logged in with a password containing `/ : # % ? @`; an administrator was created and signed
in; and an event published four seconds into an open, compressed event stream arrived about
50 ms later. That stream goes through the same wrapper as a chat turn; no turn was run
against a live model.

## Not done

**Not yet deployed to a real AWS account**, which the report asked for. The session had no
working AWS credentials. Login through RDS Proxy, streaming through CloudFront, and the
security groups and routes are unproven until that happens. The guide says so.

## Merging forward to `main` after #453

- Expect conflicts in `wayfinder-lambda-stack.ts` and its test, `container.ts`, `package.json`,
  `tsconfig.json`, `open-next.config.ts` and the document extractor.
- The backend function takes over what the web function has here: `provideApplicationAccess`
  plus the `LISTEN` secret. The scheduler tick function needs `provideApplicationAccess` plus
  the scheduler secret, in place of its unwrapped value.
- `getContainer` in `handlers/container.ts` is now asynchronous, so `backend.ts` must await
  it. `tick-scheduler.ts` must call `loadSecrets` before importing the route.
- **The UI function must hold no credentials.** Drop `handlers/web.ts`, its build step and
  the PDF packages from the OpenNext config, and return its handler to `index.handler`.
