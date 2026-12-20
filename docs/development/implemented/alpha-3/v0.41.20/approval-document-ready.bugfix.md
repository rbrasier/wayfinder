# Approval waits for the subject document — every signing path (v0.41.20)

## Approved change summary

Brings in the approvals change set (decision routing split out of `DecideApproval`;
approval held while the subject step's document generates) and closes the two
paths it left open. Approval — plain, drawn or certificate — now waits while the
subject step's latest document is being generated, and is refused while it failed
to generate. Changes requested and rejection still go through.

## Root cause

Proceed returns before the completed step's document is generated (v0.41.18, the chat turn reliability change), so an
approval can arrive first. The change set held `DecideApproval` while the latest
milestone was `pending`, but:

- Certificate signing does not pass through `DecideApproval` until the very end.
  `StartCertificateSigning` and the service leg freeze the subject document first,
  and `loadSubjectDocument` picks the newest message that already carries a
  document — during a regeneration, the previous version. The approver would sign
  the old document.
- A `failed` generation (including one read as failed after the 15-minute stale
  window) let approval through, and the signature again landed on the previous
  version.

## Fix applied

- `subjectDocumentReady` (`approvals/subject-document.ts`): reads the subject step's
  latest assistant message; `pending` refuses with "The document is still being
  generated. Try again in a moment.", `failed` refuses with "The latest document
  could not be generated. Regenerate it, or request changes, before approving." A
  missing or legacy status reads as ready; a read failure does not block.
- Called by `DecideApproval` (approval only), `StartCertificateSigning`, and
  `freezeDocumentForSigning`, which both certificate legs pass through — so a
  regeneration that begins after the approver left for their provider is caught on
  return, and the signing attempt is rejected without freezing anything.
- Decision routing (advance, route back, hold, cancel) moved verbatim into
  `DecisionRouting`; only `routeBackOrCancel`'s input type narrowed to the two
  fields it reads. `decide-approval.ts` drops from 793 to under 700 lines.

## Tests

- `decide-approval-signing.test.ts`: pending refuses, complete approves, changes
  requested go through while pending, failed refuses (new).
- `certificate-signing.test.ts` (new block): start refuses while pending and when
  failed; a regeneration begun after start rejects the service leg without freezing
  the previous version or recording a decision.
- `decide-approval-routing.test.ts`: the moved routing tests.
- No e2e — covered at the application layer.

## Version

0.41.19 → **0.41.20** (PATCH on release/alpha-3: no schema change). `VERSION` and `package.json` match.
