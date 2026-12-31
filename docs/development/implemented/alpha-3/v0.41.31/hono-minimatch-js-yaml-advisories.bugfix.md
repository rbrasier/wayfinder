# Bug fix — hono, minimatch and js-yaml advisories (Dependabot #122–#124)

## Approved change summary

- Fix #122 (`hono`) and #123 (`minimatch` in the workspace) completely.
- Fix #124 (`minimatch` in `deploy/lambda`) as far as possible. One copy is bundled inside `aws-cdk-lib`, whose latest release still ships a vulnerable version, so it is recorded as an exception and **#124 stays open**.
- Also fix a high `js-yaml` advisory that both lockfile audits report.
- Regression test first. No e2e spec. PATCH bump to 0.41.31 (0.41.30 was taken by another fix while this PR was open), into `release/alpha-3`.

Out of scope: moving `aws-cdk-lib` either way. 2.277.0, which `npm audit` suggests, bundles `minimatch` 10.2.6 and brings back GHSA-g3hv-75wg-m249. 2.280.1 bundles 11.0.22, which is still vulnerable.

## Advisories

| Alert | Advisory | Package | Lockfile | Affected | Patched |
|---|---|---|---|---|---|
| #122 (Low) | GHSA-fchq-xxfc-3c5m | hono | `pnpm-lock.yaml` | `<4.13.26` | 4.13.26 |
| #123 (Moderate) | GHSA-p9q2-3w37-w9wr | minimatch | `pnpm-lock.yaml` | `>=11.0.0 <11.0.25` | 11.0.25 |
| #124 (Moderate) | GHSA-p9q2-3w37-w9wr | minimatch | `deploy/lambda/package-lock.json` | `>=11.0.0 <11.0.25` | 11.0.25 |
| — (Moderate) | GHSA-69rp-mmxg-f33g | @isaacs/nonrecursive-glob-match | both | `>=1.0.1 <=1.1.10` | 1.1.11 |
| — (High) | GHSA-2xrw-5p2q-h55j | js-yaml | both | `>=3.0.0 <3.15.3`, `>=4.0.0 <4.3.3` | 3.15.3, 4.3.3 |

The `minimatch` move also clears GHSA-49wm-jrhm-7jr8, GHSA-2mvf-44v5-7m6v, GHSA-69rp-mmxg-f33g and GHSA-x3pc-7mcg-p4r2 outside the CDK bundle.

## Root cause (verified)

- All the packages are transitive. The override floors from earlier advisories sat below the new fixes, so the lockfiles still resolved `hono` 4.13.21, `minimatch` 11.0.10, and `js-yaml` 4.3.2 and 3.15.2.
- `deploy/lambda` had no `js-yaml` override.
- `aws-cdk-lib` 2.279.0 bundles `minimatch` 11.0.12 and `@isaacs/nonrecursive-glob-match` 1.1.10. npm overrides cannot reach bundled copies.

## Reproduction

1. On `release/alpha-3` at 0.41.29, run `pnpm audit`: 9 advisories.
2. In `deploy/lambda`, run `npm audit`: 4 vulnerable packages.

## Fix applied

- **Root `pnpm.overrides`:** `hono` `>=4.13.26 <5`, `minimatch@9`, `@10` and `@11` `>=11.0.25 <12`, `js-yaml@3` `>=3.15.3 <4`, `js-yaml@4` `>=4.3.3 <5`.
- **Companion pin (not in the approved summary):** `brace-expansion@5` moves from 5.0.12 to 5.1.6. `minimatch` 11.0.31 requires `^5.1.6`, and the old pin forced it below that, without the expansion step limit added in 5.1.
- **`deploy/lambda` overrides:** `minimatch` under `@typescript-eslint/typescript-estree` `>=11.0.25 <12`, and a new `js-yaml` `>=4.3.3 <5`.
- **Regression test:** `scripts/lockfile-advisories.test.mjs`, run by `validate.sh` section 11e, has the new floors. Both lockfile cases failed before the fix and pass after it.
- **E2E:** none. No user-facing behaviour changed, and the lockfile test is the guard.

## Known limitations

- **#124 stays open** until an `aws-cdk-lib` release bundles `minimatch` 11.0.25 or later. The library is imported only by the stack code in `infra/`, not by the request handlers, and that code sets no exclude patterns.
- The test exempts only the named advisory at each of the two bundled paths. It fails once a bundled copy is patched, so the exemption has to be removed when `aws-cdk-lib` is upgraded.
