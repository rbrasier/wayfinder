# Dependabot fix: maven 3.10.0-eclipse-temurin-27 base image (v0.41.16)

- **PR**: #413, `chore(deps): Bump maven from 3.9-eclipse-temurin-26 to 3.10.0-eclipse-temurin-27`
- **Base**: `release/alpha-3`, head `dependabot/docker/release/alpha-3/maven-3.10.0-eclipse-temurin-27`
- **Version**: PATCH 0.41.15 → 0.41.16

## What was wrong

- **The branch was behind its base, not broken by the bump.** It was cut before
  #422 patched cross-spawn and minimatch on `release/alpha-3`, so "Security scan",
  "Typecheck / Lint / Test / Validate", "Build container image" (Trivy) and
  "Lambda deployment target" (`npm audit`) all reported those advisories:

  ```
  critical — cross-spawn — GHSA-ghv9-86vm-4v8m — cross-spawn: Command injection on Windows when spawning batch files
  high — minimatch — GHSA-cf2h-pxjq-68xw — minimatch: Quadratic compile time for long wildcard patterns
  ```

  The `dss-build` stage on the new maven image built successfully in the same
  run (51214800533), and "Signature engine (DSS) against the mock CA" passed.
- **Version clash.** #422 also took 0.41.14, the version the bump workflow gave
  this PR, so after merging the base the PR carried no PATCH bump of its own.

## Fix

- Merged `release/alpha-3` into the branch, bringing in #422.
- Set `VERSION` and root `package.json` to the next PATCH above the base: 0.41.15 at first, then 0.41.16 once #429 took 0.41.15.
- The maven bump is kept as Dependabot raised it.

## Not this PR's

GHSA-p4f5-76q4-ffq7 (critical, vite) was published after the base branch last
ran CI and failed the same audit checks on `release/alpha-3` itself. #429 fixed
it on the release branch (0.41.15); a second merge of the base brought that in,
and this PR moved to the next PATCH, 0.41.16.

## How it was checked

- `./scripts/audit-check.sh` on the merged branch: no blocking advisories.
- Every check except the vite-driven audit gates passed on 9d36337, Playwright
  E2E included (173 passed).
- The image build and the DSS check are confirmed by CI.
