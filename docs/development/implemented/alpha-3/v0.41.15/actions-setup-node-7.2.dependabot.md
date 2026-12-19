# Dependabot fix: actions/setup-node 7.2.0 (v0.41.15)

- **PR**: #423, `chore(deps): Bump actions/setup-node from 7.1.0 to 7.2.0 in the actions group`
- **Base**: `release/alpha-3`, head `dependabot/github_actions/release/alpha-3/actions-321546ba53`
- **Version**: PATCH 0.41.14 → 0.41.15

## What was wrong

- **No PATCH bump.** Every check passed, but the PR still carried the base's
  0.41.14. "Bump PATCH on Dependabot PRs" (`dependabot-version-bump.yml`) ended in
  `startup_failure` on this PR (run 48268638147), with no job started, so it never
  added the bump. The same startup failure has hit every `pull_request_target`
  run of that workflow and of `dependabot-release-port.yml` since 3 December; the
  workflow files have not changed since 11 November, so the cause is outside the
  repository (an Actions setting), and is left to a maintainer.

## Fix

- Set `VERSION` and root `package.json` to 0.41.15, the bump the workflow would
  have made. The `actions/setup-node` pin is kept as Dependabot raised it.

## Not this PR's

GHSA-p4f5-76q4-ffq7 (critical, vite) was published after the base branch last
ran CI and now fails the audit checks on `release/alpha-3` itself. It needs its
own fix on the release branch.

## How it was checked

- The workflow-only change already passed every check on 20100aaa; this commit
  changes only the version strings and this doc. CI on the new head confirms it.
