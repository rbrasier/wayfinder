# Forward merge: `release/alpha-3` (PRs #441–#443) into `main` (v0.41.27)

## Change summary

Periodic forward merge of `release/alpha-3` into `main`, as described in
[`managing-releases.md`](../../../../guides/managing-releases.md) and `/release`
Operation C. Shipped as a patch bump so the merge-back can be traced like a bugfix.

## What came across

Everything on `release/alpha-3` since the previous forward merge (v0.41.24,
PR #440, which took the release line up to PR #439):

| Release-line change | Release PR | Release version | Trace doc |
|---|---|---|---|
| **Node 24 runtime**: image, API bundle and CI move off end-of-life Node 20; `engines.node` is `>=22`; the Lambda CI job runs on Node 22 to match its deployed runtime | #441 | 0.41.24 | [`node-24-runtime.bugfix.md`](../../alpha-3/v0.41.24/node-24-runtime.bugfix.md) |
| **Session access checks and SSO claim organisations**: approval requests, Collaborate links and starting a chat all apply the access rules; the organisation claim is read at sign-in; `better-auth` and `axios` advisories | #443 | 0.41.25 | [`session-access-checks.bugfix.md`](../../alpha-3/v0.41.25/session-access-checks.bugfix.md) |
| **Public registration setting enforced on the server**, and `migrate` documented for Railway | #442 | 0.41.26 | [`registration-setting-and-railway-migrate.bugfix.md`](../../alpha-3/v0.41.26/registration-setting-and-railway-migrate.bugfix.md) |

The release line's trace docs come across unchanged, in the place they were
written. This file is the record of the merge on `main`.

## Integrity of `main`

`main` had not changed since PR #440, and since the line was cut it has carried
only forward-merge records. Git merged everything cleanly except `VERSION` and the
root `package.json` version. After the merge, the only differences from
`release/alpha-3` are those records and the version. Checked against `main`:

- **Migrations.** None, so `release-line-reconciliation.ts` needs no entry.
- **Lockfile.** `pnpm install --frozen-lockfile` accepts the merged lockfile.
- **ADR / PRD numbering.** No ADR or PRD is added or amended.
- **Behaviour.** Brought across as written on the release line. The upgrade notes
  in the v0.41.25 doc apply to `main` too: Collaborate links copied before the
  change no longer admit new people, and Create chats is now enforced.

## Version numbering

0.41.24 → **0.41.27** (patch). The release line reached 0.41.26 with #442, so
`main` moves to 0.41.27 to stay above it. `VERSION` and `package.json` match.

0.41.24 was used on both lines: by #440 on `main` and by #441 on
`release/alpha-3`. Their trace docs sit in separate line folders, so nothing
collides, but the number alone does not identify a build.

## Deliberately not taken

Nothing. Every commit applies to `main` as it is.
