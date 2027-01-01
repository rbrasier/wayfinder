# Forward merge: `release/alpha-3` (PRs #452–#456) into `main` (v0.41.32)

## Change summary

Periodic forward merge of `release/alpha-3` into `main`, as described in
[`managing-releases.md`](../../../../guides/managing-releases.md) and `/release`
Operation C. Shipped as a patch bump so the merge-back can be traced like a bugfix.

## What came across

Everything on `release/alpha-3` since the previous forward merge (v0.41.29,
PR #448, which took the release line up to PR #447):

| Release-line change | Release PR | Release version | Trace doc |
|---|---|---|---|
| **Finished and failed steps no longer run again**, picked trigger inputs reach every step type, and copied flows keep picked values | #452 | 0.41.29 | [`unattended-step-reruns.bugfix.md`](../../alpha-3/v0.41.29/unattended-step-reruns.bugfix.md) |
| **The AWS Lambda deployment starts and logs in to its database**: secrets read at startup, complete bundles, streaming | #454 | 0.41.30 | [`lambda-start-and-database.bugfix.md`](../../alpha-3/v0.41.30/lambda-start-and-database.bugfix.md) |
| **Maven build image** 3.10.0 → 3.10.2 in the `Dockerfile` | #455 | no bump | none (Dependabot) |
| **`hono`, `minimatch` and `js-yaml` advisories** patched | #456 | 0.41.31 | [`hono-minimatch-js-yaml-advisories.bugfix.md`](../../alpha-3/v0.41.31/hono-minimatch-js-yaml-advisories.bugfix.md) |

The release line's trace docs come across unchanged, in the place they were
written. This file is the record of the merge on `main`.

## Integrity of `main`

`main` had not changed since PR #448, and since the line was cut it has carried
only forward-merge records. Git merged everything cleanly except `VERSION` and the
root `package.json` version. After the merge, the only differences from
`release/alpha-3` are those records and the version. Checked against `main`:

- **Migrations.** None, so `release-line-reconciliation.ts` needs no entry.
- **Lockfiles.** Both come across as the release line has them.
- **ADR / PRD numbering.** No ADR or PRD is added or amended.
- **Behaviour.** Brought across as written on the release line. Its known limits
  apply here too: the Lambda deployment is unproven on a real AWS account, and
  Dependabot #124 stays open until `aws-cdk-lib` bundles a patched `minimatch`.

## Effect on work not yet on `main`

PR #453 (separate the UI from the backend) was open against `main` at the time of
this merge and changes the same Lambda files. The "Merging forward" section of the
#454 trace doc says how to combine the two, including that the UI function must hold
no credentials. That applies when #453 next takes in `main`.

## Version numbering

0.41.29 → **0.41.32** (patch). The release line reached 0.41.31 with #456, so
`main` moves to 0.41.32 to stay above it. `VERSION` and `package.json` match.

0.41.29 was used on both lines: by #448 on `main` and by #452 on
`release/alpha-3`. Their trace docs sit in separate line folders, so nothing
collides, but the number alone does not identify a build.

## Deliberately not taken

Nothing. Every commit applies to `main` as it is.
