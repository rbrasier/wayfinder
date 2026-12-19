# Forward merge: `release/alpha-3` (PRs #413, #423, #429) into `main` (v0.41.16)

## Approved change summary

Periodic forward merge of `release/alpha-3` into `main`, as described in
[`managing-releases.md`](../../../../guides/managing-releases.md) and `/release`
Operation C. Shipped as a patch bump so the merge-back can be traced like a bugfix.

## What came across

Everything on `release/alpha-3` since the previous forward merge (v0.41.15,
PR #426, which took the release line up to PR #422):

| Release-line change | Release PR | Release version | Trace doc on `release/alpha-3` |
|---|---|---|---|
| **Vite dev-server RCE advisory (GHSA-p4f5-76q4-ffq7)**: root `pnpm.overrides` `vite` `^6.4.4` → `^6.4.6`; `deploy/lambda` gets `aws-cdk-lib` `^2.279.0` (bundled minimatch 11.0.12, GHSA-3924-r96c-gp9w) and a `"vite": ">=8.3.7 <9"` override, with a regenerated lockfile; `scripts/lockfile-advisories.test.mjs` gains the vite and minimatch floors as regression tests | #429 | 0.41.15 | [`alpha-3/v0.41.15/vite-dev-server-rce.bugfix.md`](../../alpha-3/v0.41.15/vite-dev-server-rce.bugfix.md) |
| **maven 3.10.0-eclipse-temurin-27** base image for the `dss-build` stage of the `Dockerfile` | #413 | 0.41.15 | [`alpha-3/v0.41.15/maven-3.10-temurin-27.dependabot.md`](../../alpha-3/v0.41.15/maven-3.10-temurin-27.dependabot.md) |
| **actions/setup-node 7.2.0** pin in `ci.yml`, `e2e.yml`, `waiver-review.yml` and `dependabot-release-port.yml` | #423 | 0.41.15 | [`alpha-3/v0.41.15/actions-setup-node-7.2.dependabot.md`](../../alpha-3/v0.41.15/actions-setup-node-7.2.dependabot.md) |

The release line's trace docs come across unchanged, in the place they were
written. This file is the record of the merge on `main`.

## Integrity of `main`

Since PR #426, `main` had not changed, so none of the files the release line
touched had moved on this side. Git merged everything cleanly — `VERSION` and the
root `package.json` version already matched on both sides at 0.41.15, so there
was no conflict; the version is bumped to 0.41.16 on top. Checked against `main`:

- **Migrations.** None in this range. The journal is unchanged, so
  `release-line-reconciliation.ts` needs no entry.
- **Lockfile.** `pnpm-lock.yaml` merged cleanly because `main`'s dependency set
  equals the release line's; `pnpm install --frozen-lockfile` accepts it.
- **ADR / PRD numbering.** No new ADRs or PRDs, so nothing can collide.
- **Behaviour.** Dependency floors, a build-stage base image and CI action pins
  only; no application code or UI changes.

## Deliberately not taken

Nothing. Every commit applies to `main` as it is.

Dependabot #427 (minimatch + aws-cdk-lib) and #428 (vite 8.4.4), both open
against `main` for `deploy/lambda`, are superseded by #429 arriving through this
merge; they can be closed once it lands.

## Version

0.41.15 → **0.41.16** (patch). Both branches were on 0.41.15 (the release line
reached it with #413/#423/#429; `main` with the previous forward merge), so
`main` moves to 0.41.16 to stay above the release branch and keep every version
unique. `VERSION` and `package.json` match.
