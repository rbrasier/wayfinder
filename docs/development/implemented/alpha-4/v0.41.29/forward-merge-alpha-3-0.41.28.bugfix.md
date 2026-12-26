# Forward merge: `release/alpha-3` (PRs #446–#447) into `main` (v0.41.29)

## Change summary

Periodic forward merge of `release/alpha-3` into `main`, as described in
[`managing-releases.md`](../../../../guides/managing-releases.md) and `/release`
Operation C. Shipped as a patch bump so the merge-back can be traced like a bugfix.

## What came across

Everything on `release/alpha-3` since the previous forward merge (v0.41.27,
PR #445, which took the release line up to PR #442):

| Release-line change | Release PR | Release version | Trace doc |
|---|---|---|---|
| **Sign-in attempts counted per visitor behind several proxies**: new optional `TRUSTED_PROXY_IPS`, Railway recognised without configuration, and the password sign-in limit raised from 3 to 20 per 10 seconds per address | #446 | 0.41.27 | [`per-visitor-sign-in-limit.bugfix.md`](../../alpha-3/v0.41.27/per-visitor-sign-in-limit.bugfix.md) |
| **One trusted visitor address for the request limits**: the app's own limiter, which also guards first-run setup, reads the address from the same place as Better Auth's | #447 | 0.41.28 | [`visitor-address-in-request-limits.bugfix.md`](../../alpha-3/v0.41.28/visitor-address-in-request-limits.bugfix.md) |

The release line's trace docs come across unchanged, in the place they were
written. This file is the record of the merge on `main`.

## Integrity of `main`

`main` had not changed since PR #445, and since the line was cut it has carried
only forward-merge records. Git merged everything cleanly except `VERSION` and the
root `package.json` version. After the merge, the only differences from
`release/alpha-3` are those records and the version. Checked against `main`:

- **Migrations.** None, so `release-line-reconciliation.ts` needs no entry.
- **Lockfile.** Not touched by either change.
- **ADR / PRD numbering.** No ADR or PRD is added or amended.
- **Behaviour.** Brought across as written on the release line. The deployment
  advice applies to `main` too: behind two or more proxies, anywhere but Railway,
  set `TRUSTED_PROXY_IPS`, or visitors who arrive through the same outer proxy
  share one allowance.

## Version numbering

0.41.27 → **0.41.29** (patch). The release line reached 0.41.28 with #447, so
`main` moves to 0.41.29 to stay above it. `VERSION` and `package.json` match.

0.41.27 was used on both lines: by #445 on `main` and by #446 on
`release/alpha-3`. Their trace docs sit in separate line folders, so nothing
collides, but the number alone does not identify a build.

## Deliberately not taken

Nothing. Every commit applies to `main` as it is.
