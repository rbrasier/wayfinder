# Forward merge: `release/alpha-3` (PRs #431–#437, #439) into `main` (v0.41.24)

## Approved change summary

Periodic forward merge of `release/alpha-3` into `main`, as described in
[`managing-releases.md`](../../../../guides/managing-releases.md) and `/release`
Operation C. Shipped as a patch bump so the merge-back can be traced like a bugfix.

## What came across

Everything on `release/alpha-3` since the previous forward merge (v0.41.16,
PR #430, which took the release line up to PR #429):

| Release-line change | Release PR | Release version | Trace doc on `release/alpha-3` |
|---|---|---|---|
| **Signatures panel**: drawn and attested signatures listed alongside certificates, Re-check only when a certificate exists, panel on the signed copy under a granted approval, per-document listing, "recorded off system" marker | #431 | 0.41.16 | [`alpha-3/v0.41.23/signatures-panel.enhancement.md`](../../alpha-3/v0.41.23/signatures-panel.enhancement.md) (moved from `v0.41.16/` by #439) |
| **Structured output repair**: near-miss structured output repaired before it fails the schema, reasoning off for prose-only AI calls, structured-step fallback to the values its own turns recorded | #432 | 0.41.17 | [`alpha-3/v0.41.17/structured-output-repair.enhancement.md`](../../alpha-3/v0.41.17/structured-output-repair.enhancement.md) |
| **Durable document generation after Proceed**: a job row per milestone message, retried by the scheduler tick after a restart, failed after 3 attempts so Regenerate is offered. Adds migration `0064_durable_document_generation_jobs` | #433 | 0.41.18 | [`alpha-3/v0.41.18/durable-document-generation-job.enhancement.md`](../../alpha-3/v0.41.18/durable-document-generation-job.enhancement.md) |
| **Extraction**: many-files records, computed run facts, tolerant parsing, XLSX, knowledge index status | #434 | 0.41.19 | [`alpha-3/v0.41.19/extraction-many-files.enhancement.md`](../../alpha-3/v0.41.19/extraction-many-files.enhancement.md) |
| **Approval waits for the subject document** on every signing path (plain, drawn, certificate); refused while generation failed | #435 | 0.41.20 | [`alpha-3/v0.41.20/approval-document-ready.bugfix.md`](../../alpha-3/v0.41.20/approval-document-ready.bugfix.md) |
| **OpenTelemetry tracing** for web and api through the standard `OTEL_*` variables, with URL and error redaction | #436 | 0.41.21 | [`alpha-3/v0.41.21/telemetry.enhancement.md`](../../alpha-3/v0.41.21/telemetry.enhancement.md) |
| **OpenID Connect sign-in** for any admin-configured OIDC provider, linking only to existing accounts with a verified address (ADR-034 amendment) | #437 | 0.41.22 | [`alpha-3/v0.41.22/oidc-sign-in.enhancement.md`](../../alpha-3/v0.41.22/oidc-sign-in.enhancement.md) |
| **semver ReDoS and terser sourcemap-leak advisories**: overrides and lockfile floors | #439 | 0.41.23 | [`alpha-3/v0.41.23/semver-terser-advisories.bugfix.md`](../../alpha-3/v0.41.23/semver-terser-advisories.bugfix.md) |

The release line's trace docs come across unchanged, in the place they were
written. This file is the record of the merge on `main`.

## Integrity of `main`

Since PR #430, `main` had not changed, and since the line was cut `main` has
carried only forward-merge records, so none of the files the release line
touched had moved on this side. Git merged everything cleanly except `VERSION`
and the root `package.json` version (0.41.16 on `main`, 0.41.23 on the release
line), which are set to 0.41.24. Checked against `main`:

- **Migrations.** One: `0064_durable_document_generation_jobs` (declares
  `-- data-impact: preserved`). `main`'s journal ended at `0063`, the same as the
  release line's before it, so `0064` takes the same number and journal
  timestamp on both lines. A database upgraded along `release/alpha-3` and one
  built from `main` have the same history, so `release-line-reconciliation.ts`
  (which covers alpha-2's diverged numbering) needs no entry and no alpha-3
  fixture is needed.
- **Lockfile.** `pnpm-lock.yaml` merged cleanly because `main`'s dependency set
  equals the release line's; `pnpm install --frozen-lockfile` accepts it.
- **ADR / PRD numbering.** No new ADRs or PRDs. #437 appends a "v0.41.22: one
  OIDC provider, admin-configured" amendment to the existing ADR-034, which
  `main` had not edited, so it applies as written and nothing can collide.
- **Behaviour.** Brought across as written on the release line: the
  enhancements above are the alpha-3 behaviour `main` must not fall behind.

## Deliberately not taken

Nothing. Every commit applies to `main` as it is.

PR #438 (A2A agent steps) is still open against `release/alpha-3` and is not
part of this merge; it reaches `main` at the next forward merge once it lands.

## Version

0.41.16 → **0.41.24** (patch). The release line reached 0.41.23 with #439, so
`main` moves to 0.41.24 to stay above the release branch and keep every version
unique. `VERSION` and `package.json` match.
