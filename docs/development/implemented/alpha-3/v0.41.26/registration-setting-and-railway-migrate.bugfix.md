# Enforce the public registration setting, and document migrations on Railway (v0.41.26)

- **Base**: `release/alpha-3`
- **Version**: PATCH 0.41.24 → 0.41.26. 0.41.25 is taken by a separate fix in
  progress on the same line.
- **Source issue**: none. Both were found during a test deployment on Railway.

## Root cause

**Registration setting.** "Allow public registration" was read only by the
register page, to decide whether to show the form. The sign-up endpoint had no
knowledge of the setting.

**Railway guide.** The container image does not migrate on boot (ADR-047); each
deployment runs `migrate` as its own step. The AWS and Azure guides say so. The
Railway guide did not, nor did it say which command each service runs, so
following it gave an app on an empty database.

## Reproduction

- `registration-gate.test.ts` against 0.41.24: with the setting off, the request
  goes past the setting to the database instead of being refused.
- `node scripts/check-guide-env-coverage.mjs`, with the new rule, against the
  0.41.24 guide: `setup-railway.md never says to run the migrate command`.

## Rules, as now enforced

- When public registration is off, the server refuses email sign-up with `403`
  and says that registration is disabled.
- When the setting cannot be read, sign-up is refused with `503` rather than
  allowed.
- The setting is read on every sign-up, so a change applies immediately.
- First-run setup still creates the administrator whatever the setting says.
- Sign-in is unaffected. Microsoft Entra ID, OpenID Connect and certificate
  sign-in keep their own rules: the identity provider decides who has access.

## Fix

- `createAuth` takes an `isRegistrationEnabled` reader and checks it before Better
  Auth handles an email sign-up request.
- The web container supplies the reader. The register page's query uses the same
  one, so the form and the server cannot disagree.
- `setup-railway.md` gives the start command for each service and runs `migrate`
  as the `web` service's pre-deploy command. These are the commands the test
  deployment ran with.

## Dependency updates

`better-auth` moves from 1.7.14 to 1.7.31 for GHSA-q747-mqgr-4gh7 (high, fixed in
1.7.16), published on 22 December 2026. It concerns the phone number plugin, which
Wayfinder does not use, but it fails the audit gate for every pull request on this
line, so the fix is taken here rather than waived.

`axios` in the e2e package (a development dependency of `wait-on`) gets a floor of
1.21.0 for GHSA-6746-99mh-37fc, which fails the OSV gate in the same way.

## Database & migrations

None.

## Tests

- **Regression**: `packages/adapters/src/auth/__tests__/registration-gate.test.ts`.
- **Unit**: `readRegistrationEnabled` in `container-auth.test.ts`, and
  `parseRegistrationEnabled` in `runtime-config.test.ts`.
- **Guide**: `validate.sh` section 25 now fails if a deployment guide leaves out
  the `migrate` command.
- **E2E**: none — the regression test is the guard.
