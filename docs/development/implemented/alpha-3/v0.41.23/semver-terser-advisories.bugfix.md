# Bug fix: semver ReDoS and terser sourcemap-leak advisories (v0.41.23)

- **Severity**: minor. Both advisories are moderate, so they sit below the
  high/critical audit gate, but they stay open as Dependabot alerts.
- **Base**: `release/alpha-3`, branch `bugfix/semver-terser-advisories/claude-rbrasier`
- **Version**: PATCH 0.41.22 → 0.41.23
- **Source**: Dependabot alerts #119 (semver, `pnpm-lock.yaml`) and #113 (terser,
  `deploy/lambda/package-lock.json`). No GitHub issue.

## Approved change summary

Pin the two transitive packages to their patched releases with overrides, in the
same way as the earlier advisory fixes, and add lockfile floors so a future
regeneration cannot quietly bring them back. Runtime behaviour does not change.

## Root cause

- **GHSA-rfgr-cjwv-66j6** (node-semver ReDoS in range parsing) covers semver
  `>=6.0.0 <6.3.2` and `>=7.0.0 <7.8.6`. The workspace resolved **6.3.1** (through
  eslint-plugin-import, eslint-plugin-react and
  eslint-plugin-jsx-a11y) and **7.7.4 / 7.8.5** (various). Nothing in the
  workspace pinned these, so the lockfile kept the versions it had.
- **GHSA-6jpm-p5cq-9q44** (terser: input sourcemap `sourcesContent` leaks input
  source) covers terser `>=5.0.0 <5.51.3`. `deploy/lambda` resolved **5.46.0**
  because `@node-minify/terser@10.5.0` (from `@opennextjs/aws`) pins `terser`
  to exactly `5.46.0`. Dependabot cannot raise an exact pin, and no
  `@node-minify/terser` release on the 10.x line takes a newer terser.
  `deploy/lambda` does not resolve semver at all.

## Reproduction

On `release/alpha-3` at 71ddddd (and unchanged at 244e711): `pnpm audit` reports semver 6.3.1, 7.7.4 and
7.8.5 under GHSA-rfgr-cjwv-66j6, and `cd deploy/lambda && npm audit` reports
terser 5.0.0 - 5.51.2 through `@node-minify/terser` and `@opennextjs/aws`.

## Fix

- Root `package.json` `pnpm.overrides`: `"semver@6": ">=6.3.2 <7"` and
  `"semver@7": ">=7.8.6 <8"`. Major lines stay as they are, so consumers that
  ask for `^6` keep a 6.x copy. The lockfile resolves 6.3.2 and 7.8.6.
- `deploy/lambda/package.json` `overrides`: `"terser": ">=5.51.3 <6"`. The
  lockfile resolves 5.51.4, and nothing else in that lockfile changes. It was
  regenerated without `--legacy-peer-deps`, because that flag strips the 60
  optional peer entries (the sharp binaries among them) that the lockfile keeps.

## Regression test

`scripts/lockfile-advisories.test.mjs` gains floors for semver 6.0.0 → 6.3.2,
semver 7.0.0 → 7.8.6 and terser 5.0.0 → 5.51.3, plus a case that pins down the
per-line semver floors. Before the fix, both lockfile cases failed (semver@6.3.1,
7.7.4, 7.8.5; terser@5.46.0). After the fix, all 5 cases pass.

E2E: none. A dependency floor falls in none of the groups in
`docs/guides/e2e-test-policy.md`, and the lockfile test is the guard.

## How it was checked

- `./validate.sh`: 29 passed, 0 failed (the upgrade rehearsal skipped because
  DATABASE_URL is not set).
- `deploy/lambda`: `npm ci --legacy-peer-deps`, `typecheck`, `lint`, `test`
  (19 passed, CDK synth included) and `npm audit` (0 vulnerabilities) all pass.
  terser 5.51.4 minifies correctly through its public `minify` API.

## Known limitations

- The terser override replaces an exact pin in `@node-minify/terser`. It stays
  inside terser's 5.x line, whose API that package uses. Remove it once
  `@opennextjs/aws` takes a `@node-minify/terser` that ships a patched terser.
