# Node 20 is end-of-life: move to Node 24 (v0.41.24)

- **Base**: `release/alpha-3`
- **Version**: PATCH 0.41.23 → 0.41.24
- **Source issue**: none

## Root cause

Node 20 stopped receiving security fixes on 30 April 2026. The published image,
every CI job, the API bundle target and the documented prerequisites still used
it. Nothing flagged this: `.github/dependabot.yml` ignores Node majors on purpose,
so the upgrade had to be taken by hand, and no check failed when it was not.

CI also tested `deploy/lambda` on Node 20 while the CDK stack deploys on Node 22.

## Reproduction

`node --test scripts/node-runtime.test.mjs` against 0.41.23 fails two of its three
cases: Node 20 is end-of-life, and the Lambda job does not match the stack.

## Fix

- The image is built on `node:24-bookworm-slim`, and the API bundle targets
  `node24`.
- Every workflow job runs on Node 24, except `deploy-lambda`, which runs on
  Node 22 to match its deployed runtime.
- `@types/node` is `^24` in the root, `apps/web` and `apps/web/e2e`.
- `engines.node` is `>=22`, the oldest line still supported, and the setup guides
  say the same. Node 24 is the recommended version.

## Decisions

- **24, not 26.** Node 26 is supported a year longer (to April 2029, against
  April 2028) but no longer ships corepack, which the Dockerfile and the image's
  entrypoint use to provide pnpm.
- **Lambda stays on Node 22.** AWS supports `nodejs22.x` until 30 May 2027. The
  `nodejs24.x` runtime rejects callback-style handlers, and
  `deploy/lambda/handlers/api.ts` is one, so that move is its own change.

## ADR alignment

- **ADR-017, ADR-046**: the base stays Debian (glibc), which `onnxruntime-node`
  needs. It is still one Dockerfile and one image for `web`, `api` and `migrate`.
- **ADR-047**: the `migrate` command and `RUN_MIGRATIONS_ON_START` are unchanged.
- **ADR-056**: `deploy/lambda` stays outside the workspace with its own CI job.
- **ADR-069**: the default and `-slim` images share the new base stage.
- **ADR-001**: no package source or dependency direction changes.

No ADR is amended; none fixes a Node version.

## Tests

- **Regression**: `scripts/node-runtime.test.mjs`, run by `validate.sh` section
  11g. It fails if a Node pin is end-of-life, if CI or the API bundle differs from
  the image, or if the Lambda job differs from the stack's runtime.
- **E2E**: none — the regression test is the guard.
