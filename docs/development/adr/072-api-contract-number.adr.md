# ADR-072 — A Contract Number Decides Whether UI and Backend Are Compatible

- **Status**: Accepted (scoped by `frontend-backend-separation.prd.md`)
- **Date**: 2026-12-28
- **Builds on**: ADR-071 (separate UI and backend processes)

## Context

Once the UI and backend can be deployed separately, they can be different
versions. ADR-046 prevented that by shipping one image. ADR-071 gives that up for
split deployments, so something has to replace it.

`VERSION` cannot do the job. It changes on every PATCH, including those that
touch only a component, and comparing it exactly would mean every UI fix also
redeploys the backend.

A smaller version of the problem exists already: a browser tab left open across an
upgrade runs old code against a new server.

## Decision

### 1. One integer, compared for equality

`packages/shared` exports `API_CONTRACT`, a whole number starting at 1. It rises by
one whenever the interface between the UI and backend changes. It is independent of
`VERSION` and never resets.

The two halves are compatible when their numbers are equal. There is no supported
range: a range means keeping old behaviour working, and nobody has asked for that.

### 2. Checked on every request, in two places

| Caller | Checked by | On mismatch |
| --- | --- | --- |
| Browser → UI | the forwarder | 409; the page asks the user to refresh |
| UI → backend | the backend, from the signed token | 409; the "Versions don't match" page |

Separating the two matters: refreshing fixes the first and does nothing for the
second. A request with no browser number, such as a download link or a sign-in
redirect, skips the first check only.

The check runs before the route, so a mismatch performs no reads or writes. The
refresh prompt never reloads by itself, because the user may have unsaved text.

Checking per request, not only at startup, covers either half being replaced while
the other keeps running.

### 3. CI detects a forgotten bump

A generated fingerprint is committed beside the number. It covers:

- every tRPC procedure's fully expanded input and output types, including the
  `@wayfinder/*` types they refer to;
- a manifest of the other application routes: method and path;
- the chat stream and session event shapes;
- the service token claims and forwarded header names.

CI regenerates it. If the fingerprint differs from the base branch and the number
has not risen, the check fails and gives the command to run. Expanding referenced
types is essential: otherwise a changed domain entity returned by a procedure would
go unnoticed.

**Limits:** the response bodies of the plain routes have no declared type, so a change
to one is not detected. And this sees shapes, not meaning. A field that keeps its type but changes
its meaning needs a bump the check cannot ask for. The PR template asks the
question.

### 4. Upgrade order

Migrate, then the backend, then the UI. When the contract has changed, the UI shows
"Versions don't match" between the last two steps. When it has not, either half can
be deployed alone. Release notes state the contract number, and whether it changed.

## Consequences

- UI-only fixes ship alone, which exact version matching would prevent.
- Any interface change, even adding an optional field, needs both halves deployed.
  Expect most MINOR releases to change the contract.
- Two branches that each bump the number will conflict in one file. That is
  intended: the merged interface is new to both.
- `release/alpha-3` has no contract number, so a UI and backend from different
  release lines cannot be mixed. That was never possible.

## Alternatives considered

- **Exact `VERSION` match.** Rejected: safest, but removes independent UI releases.
- **Same MINOR.** Rejected: it promises that no PATCH changes the API, and PATCH
  releases here regularly do.
- **A supported range of contracts.** Deferred: it allows upgrades with no
  interruption, at the cost of maintaining old behaviour.
- **Using the fingerprint itself as the contract.** Rejected: it cannot be ordered,
  so nobody could tell which half is behind, and it cannot record a change of
  meaning.
