# Bug fix: Vite dev-server RCE advisory blocks every build (v0.41.15)

- **Severity**: blocker — `release/alpha-3` and `main` both fail Security scan,
  Typecheck / Lint / Test / Validate, Build container image and Lambda deployment
  target, so no PR against either can go green.
- **Base**: `release/alpha-3`, branch `bugfix/vite-dev-server-rce-alpha-3/claude-rbrasier`
- **Version**: PATCH 0.41.14 → 0.41.15
- **Supersedes**: Dependabot #427 (minimatch + aws-cdk-lib) and #428 (vite 8.4.4),
  both in `deploy/lambda`, which sit on `main` because the port workflow never
  started.

## Root cause

GHSA-p4f5-76q4-ffq7 (critical, "Vite: Network-exposed development server permits
remote code execution") was published after both base branches last ran CI. It
covers vite `>=4.0.0 <6.4.6` and `>=8.3.0 <8.3.7`:

- The workspace resolves **vite 6.4.5**, through the root `pnpm.overrides` entry
  `"vite": "^6.4.4"`. `scripts/audit-check.sh` reports
  `critical — vite — GHSA-p4f5-76q4-ffq7`, and Trivy flags the same copy in the
  container image (CVE-2026-140097, fixed in 6.4.6).
- `deploy/lambda` resolves **vite 8.3.5** as a dependency of vitest, so its
  `npm run audit` step fails too.

`deploy/lambda` also bundles minimatch 11.0.9 inside aws-cdk-lib
(GHSA-3924-r96c-gp9w, low, fixed in 11.0.10). An npm override cannot reach a
bundled copy, so the fix is the aws-cdk-lib release that bundles 11.0.12.

## Reproduction

On `release/alpha-3` at e69141d: `./scripts/audit-check.sh` fails on vite, and
`cd deploy/lambda && npm audit --audit-level=high` reports vite 8.3.0 - 8.3.6 as
critical.

## Fix

- Root `package.json`: the `vite` override `^6.4.4` → `^6.4.6`. The lockfile was
  rebuilt with `pnpm install --lockfile-only` and now resolves 6.4.6 throughout.
- `deploy/lambda/package.json`: `aws-cdk-lib` `^2.278.0` → `^2.279.0` (bundles
  minimatch 11.0.12, the bump in #427), and a `"vite": ">=8.3.7 <9"` override in
  the same style as the existing `cross-spawn` one. The lockfile now resolves
  vite 8.4.4, the version #428 proposed. An override was used because
  `npm update vite --package-lock-only` fails with npm's
  `Cannot read properties of null (reading 'edgesOut')` when there is no
  `node_modules`, and the override also keeps a future regeneration honest.

## Regression test

`scripts/lockfile-advisories.test.mjs` gains three advisory floors: vite 4.0.0 →
6.4.6, vite 8.3.0 → 8.3.7 and minimatch 11.0.6 → 11.0.10. It also gains a case
that pins down the per-line vite floors. Before the fix the two lockfile cases
failed on `vite@6.4.5`, `vite@8.3.5` and `minimatch@11.0.9`. After the fix all
4 cases pass.

E2E: none. The behaviour is a dependency floor, which no e2e group in
`docs/guides/e2e-test-policy.md` covers; the lockfile test is the guard.

## How it was checked

- `./scripts/audit-check.sh`: no blocking advisories.
- `deploy/lambda`: `npm ci --legacy-peer-deps`, `typecheck`, `lint`, `test`
  (19 passed, CDK synth included) and `npm run audit` all pass. The integration
  tests need Postgres and run in CI.
- `pnpm build` succeeds; `./validate.sh` passes.

## Out of scope

- The Dependabot port and PATCH-bump workflows have ended in `startup_failure`
  on every `pull_request_target` run since 3 December. Their files have not
  changed since 11 November, so the cause is a repository Actions setting.
- terser / semver moderate advisories in `deploy/lambda`: below the gate, and
  terser has no fix.
