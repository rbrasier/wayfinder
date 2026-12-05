# Signatures panel: drawn and attested signatures, per-document listing (v0.41.19)

## Approved change summary

Brings in the signatures-panel change set and finishes it. The panel lists
signatures made by drawing or attestation as well as certificates, offers Re-check
only when a certificate exists, and appears on the signed copy under a granted
approval as well as on a frozen PDF. Each document card now lists only the
signatures on its own document, and a decision recorded off system on the
approver's behalf is marked as such whatever the signing method.

- **Drawn and attested entries** (`ListSessionSignatures`): an approved decision that
  filled a signature slot without a certificate is read from the record it froze —
  method (drawn when a drawing path is recorded, otherwise attested), signer name
  and decision time — and labelled "Signed — drawn" / "Signed — attested".
- **Re-check** shows only when the list holds a certificate signature: the engine
  only validates certificates.
- **Signed copy**: the panel shows on a frozen PDF or on the copy offered under a
  granted approval decision (`showsSignaturesPanel`).
- **Per-document listing**: `listForSession` takes an optional `messageId`; the
  use case resolves that message's step (refusing a message from another session)
  and keeps only approvals whose subject step matches — the subject node cached on
  the approval's record, or carried by a certificate attempt in flight. Every
  document card passes its own message.
- **Recorded off system**: each entry carries `recordedOffSystem` — a certificate
  record of method `off_system`, or a slot record carrying
  `<step>.off_system_approved_on` — and the panel appends "· recorded off system".

## Tests

- `session-signatures.test.ts`: drawn, attested, not-approved; off-system slot and
  certificate entries; scoping to the named document; nothing for another
  session's message.
- `signatures-panel-state.test.ts`, `document-card-state.test.ts`.
- No e2e — covered at the application and component-helper layers.

## Known limitations

- Re-check still re-validates every certificate signature in the session, not only
  the card's document.
- The signature metadata export lists off-system slot decisions by method only.

## Version

0.41.18 → **0.41.19** (PATCH on release/alpha-3: new behaviour). `VERSION` and `package.json` match.
