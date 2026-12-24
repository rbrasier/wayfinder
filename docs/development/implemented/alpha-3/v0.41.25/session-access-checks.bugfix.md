# Session access checks and SSO claim organisations (v0.41.25)

- **Base**: `release/alpha-3`
- **Version**: PATCH 0.41.24 → 0.41.25
- **Source issue**: none

## Root cause

Three access rules were applied in some places and not in others, and one setting
had no code behind it.

- **Approval requests**: deciding an approval checked the caller. Preparing and
  sending the request did not apply the session's own access rule.
- **Collaborate links**: the link was the chat's plain address, so the server could
  not tell an invited person from any other visitor. Flow visibility was the only
  test.
- **Starting a chat**: the list of flows was filtered by visibility, but the start
  action did not repeat the filter or check the Create chats permission.
- **Organisation by SSO claim**: the strategy could be saved in Admin →
  Organisations, but nothing read the claim at sign-in.

## Reproduction

The regression tests below fail against 0.41.24: 14 in `apps/web` and 4 in
`packages/application`.

## Fix

- `AuthoriseApprovalRequest` decides who may prepare or send an approval request:
  the chat's owner, a participant who can write, an approver already named on the
  chat, or someone with Oversight. The three router procedures ask it first.
- The Collaborate link carries an invite signed by the server. It is tied to one
  chat and lasts 7 days. Joining needs the invite and a flow the person can see.
- `session.create` requires Create chats and a flow the caller can see, is named
  on, or oversees. The New chat controls are hidden without the permission.
- `ResolveOrganisationOnSignIn` reads the configured claim from the ID token stored
  at sign-in. It matches an organisation by name, ignoring case, and creates it if
  there is none.
- Being sent to sign in keeps the query string of the page asked for.

## Decisions

- **An invite never widens a flow.** This keeps the v1.56.0 rule that a link cannot
  grant more than the flow's own visibility.
- **The invite is stateless.** It needs no table, so there is no migration. The
  cost is that one link cannot be revoked before it expires.
- **Only the owner and Oversight can copy a Collaborate link.** A collaborator
  cannot invite others.
- **Existing members are never moved.** Claim matching applies to people with no
  organisation, as the other strategies do.

## Behaviour to know when upgrading

- Links copied before this version no longer admit new people. People who had
  already joined keep their access.
- An install that removed Create chats from the Everyone role now has that enforced.
- With the claim strategy, renaming an organisation breaks its match, and the next
  new person creates one under the claim's value.
- Someone signed out who opens a Collaborate link may need to open it again after
  signing in, because some sign-in methods return to My Chats.

## ADR alignment

- **ADR-001**: the claim is read through a domain port, `ISsoClaimReader`, with its
  implementation in `packages/adapters`.
- **ADR-018**: a named approver keeps read-only access to the chat.
- **ADR-021, ADR-036**: permission and group checks reuse the existing helpers.
- **ADR-038**: organisations remain a sharing scope. This change does not make them
  an isolation boundary.
- **ADR-065**: unattended runs call the use cases directly and are unaffected.
- **ADR-066**: Oversight is the only override.

No ADR is amended.

## Tests

- **Regression**: `approval-authorisation.test.ts`, `session-access.test.ts` and
  `middleware.test.ts` in `apps/web`; `authorise-approval-request.test.ts`,
  `resolve-session-access.test.ts` and `resolve-organisation-on-sign-in.test.ts` in
  `packages/application`; `session-invite.test.ts` and `sso-claim-reader.test.ts` in
  `packages/adapters`.
- **E2E**: none — the regression tests are the guard.

## Dependency updates

`axios`, used only by the e2e tooling, moves from 1.20.0 to 1.23.0 for
GHSA-6746-99mh-37fc.

`better-auth` moves from 1.7.14 to 1.7.31. GHSA-q747-mqgr-4gh7 (fixed in 1.7.16) was
published while this fix was in progress and fails the audit gate. Wayfinder does not
use the affected phone number plugin. The 0.41.26 change carries the same updates.
