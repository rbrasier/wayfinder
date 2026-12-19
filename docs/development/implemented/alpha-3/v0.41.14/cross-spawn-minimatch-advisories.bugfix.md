# Bug fix — cross-spawn and minimatch advisories; e2e PR comment on fork PRs (v0.41.14)

## Approved change summary

Two advisories published after the last green `release/alpha-3` run fail the audit
gates on every pull request against the line, Dependabot's included (#413):
`validate.sh` check 11, the Security scan, the container image's Trivy scan and the
Lambda target's `npm audit`. Raised override floors clear both, in the root
workspace and in `deploy/lambda`.

The same change makes the e2e workflow skip its results comment on a pull request
from a fork. A fork's token is read-only, so the comment step failed with
"Resource not accessible by integration" and turned the "Merge reports & publish"
job red even when every shard passed. That job also drops a pnpm cache it never
used, whose post step failed the job whenever there was no cache to restore.

## Advisories

| Advisory | Package | Severity | Lockfile | Affected | Patched |
|---|---|---|---|---|---|
| GHSA-ghv9-86vm-4v8m | cross-spawn | Critical | both | `>=7.0.0 <7.1.0` | 7.1.0 |
| GHSA-cf2h-pxjq-68xw | minimatch | High | both | `>=11.0.0 <=11.0.6` | 11.0.7 |

`npm audit` in `deploy/lambda` also reports GHSA-c859-jr93-m5j4 and
GHSA-hqmv-qgp3-jx75 on `minimatch` up to 11.0.7, so the floor is 11.0.8.

## Root cause (verified)

- `cross-spawn` 7.0.6 is the only version either lockfile resolved, through
  `@modelcontextprotocol/sdk` (a runtime dependency), `eslint` and `spawndamnit`
  (changesets), among others. No override existed for it.
- `minimatch` 11.0.3 comes in under `@typescript-eslint/typescript-estree` as
  `minimatch@11`, which the existing `minimatch@9` / `minimatch@10` overrides do
  not select. In `deploy/lambda` the same package's override floor was 11.0.1.
- The comment step in `e2e.yml` ran for every `pull_request` event, regardless of
  where the head branch lives.

## Reproduction

1. Check out `release/alpha-3` at `4b64e76f`.
2. `./scripts/audit-check.sh` reports both advisories; `npm audit --audit-level=high`
   in `deploy/lambda` exits non-zero.
3. Open a pull request from a fork: "Merge reports & publish" fails on
   `issues.createComment` with a 403.

## Fix applied

- **Root `package.json`:** `pnpm.overrides` raises `minimatch@9` and `minimatch@10`
  to `>=11.0.8 <12`, and adds `minimatch@11: >=11.0.8 <12` and
  `cross-spawn@7: >=7.1.0 <8`. `pnpm-lock.yaml` resolves `cross-spawn` 7.1.2 and
  `minimatch` 11.0.10.
- **`deploy/lambda/package.json`:** the `typescript-estree` minimatch override goes
  to `>=11.0.8 <12`, and a `cross-spawn: >=7.1.0 <8` override is added. The lockfile
  was regenerated with `npm install --package-lock-only --legacy-peer-deps`, matching
  the `npm ci --legacy-peer-deps` the CI job runs, so only the two packages (and
  `@isaacs/nonrecursive-glob-match`, minimatch's own dependency) change.
- **`scripts/lockfile-advisories.test.mjs`:** two new floors. Both fail against the
  old lockfiles and pass now.
- **`.github/workflows/e2e.yml`:** the "Comment results on PR" step also requires
  `github.event.pull_request.head.repo.full_name == github.repository`. The summary
  still goes to the job summary.
- **`.github/workflows/e2e.yml`, "Merge reports & publish":** `pnpm/action-setup` and
  setup-node's `cache: pnpm` are removed. The job only runs `npm install`, so the
  pnpm store path never exists, and on a run with no cache to restore setup-node's
  post step failed the job with "Path Validation Error" after every real step had
  passed.

## Known limitations

- `deploy/lambda` keeps its three moderate `terser` findings, which have no fix
  available and sit below the audit gate.
- A fork's pull request gets no results comment; its job summary carries the same
  text.

## Version

0.41.13 → **0.41.14** (PATCH: no schema change). `VERSION` and `package.json` match.
