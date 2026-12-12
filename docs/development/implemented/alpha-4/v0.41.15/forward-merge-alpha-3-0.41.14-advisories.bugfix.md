# Forward merge: `release/alpha-3` (PR #422) into `main` (v0.41.15)

## Approved change summary

Periodic forward merge of `release/alpha-3` into `main`, as described in
[`managing-releases.md`](../../../../guides/managing-releases.md) and `/release`
Operation C. Shipped as a patch bump so the merge-back can be traced like a bugfix.

## What came across

Everything on `release/alpha-3` since the previous forward merge (v0.41.14,
PR #412, which took the release line up to PR #409):

| Release-line change | Release PR | Release version | Trace doc on `release/alpha-3` |
|---|---|---|---|
| **cross-spawn and minimatch advisories**: root `pnpm.overrides` raise `minimatch@9`/`@10` to `>=11.0.8 <12` and add `minimatch@11` and `cross-spawn@7` floors; `deploy/lambda` gets matching overrides and a regenerated lockfile; `scripts/lockfile-advisories.test.mjs` gains both floors as regression tests | #422 | 0.41.14 | [`alpha-3/v0.41.14/cross-spawn-minimatch-advisories.bugfix.md`](../../alpha-3/v0.41.14/cross-spawn-minimatch-advisories.bugfix.md) |
| **e2e report job on fork PRs**: the "Comment results on PR" step is skipped when the head repo is a fork (read-only token), and "Merge reports & publish" drops the unused pnpm setup and cache whose post step failed the job | #422 | 0.41.14 | (same doc) |

The release line's trace doc comes across unchanged, in the place it was
written. This file is the record of the merge on `main`.

## Integrity of `main`

Since PR #412, `main` had changed only by the v0.41.14 forward merge itself, and
none of the files the release line touched. Git merged everything cleanly —
`VERSION` and the root `package.json` version already matched on both sides at
0.41.14, so there was no conflict; the version is bumped to 0.41.15 on top.
Checked against `main`:

- **Migrations.** None in this range. The journal is unchanged, so
  `release-line-reconciliation.ts` needs no entry.
- **Lockfile.** `pnpm-lock.yaml` merged cleanly because `main`'s dependency set
  equals the release line's; `pnpm install --frozen-lockfile` accepts it.
- **ADR / PRD numbering.** No new ADRs or PRDs, so nothing can collide.
- **Behaviour.** Dependency floors and CI workflow conditions only; no
  application code or UI changes.

## Deliberately not taken

Nothing. The single commit applies to `main` as it is.

## Version

0.41.14 → **0.41.15** (patch). Both branches were on 0.41.14 (the release line
reached it with #422; `main` with the previous forward merge), so `main` moves
to 0.41.15 to stay above the release branch and keep every version unique.
`VERSION` and `package.json` match.
