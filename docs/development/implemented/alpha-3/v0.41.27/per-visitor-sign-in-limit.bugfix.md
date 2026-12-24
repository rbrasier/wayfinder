# Count sign-in attempts per visitor behind several proxies (v0.41.27)

- **Base**: `release/alpha-3`
- **Version**: PATCH 0.41.26 → 0.41.27
- **Source issue**: none. Found in the logs of a test deployment on Railway.

## Root cause

Better Auth applies its own sign-in limit in production: 3 attempts per 10 seconds
for each visitor address. It reads the address from `X-Forwarded-For`, and accepts
a header holding several addresses only when it has been told which are proxies.
Wayfinder never told it. Behind two or more proxies it found no address, logged a
warning, and counted every visitor together. A plain Railway deployment is affected:
its edge sends two addresses, and neither is fixed.

Separately, 3 per 10 seconds is too low for an office whose staff share one public
address, even when the address is read correctly.

## Reproduction

`sign-in-rate-limit.test.ts` against 0.41.26: six visitors sign in through one
extra proxy, and the fourth, fifth and sixth get `429`.

## Rules, as now enforced

- When `TRUSTED_PROXY_IPS` lists the proxies, each visitor address has its own
  sign-in limit.
- On Railway, recognised by the `RAILWAY_PROJECT_ID` it sets on every deployment, the
  visitor's address is read from `X-Real-IP`, with nothing to configure. A test
  request confirmed Railway overwrites that header. `TRUSTED_PROXY_IPS` wins if set.
- An address a visitor adds to `X-Forwarded-For` themselves is not believed.
- Anywhere else with `TRUSTED_PROXY_IPS` unset, behaviour is as before: right for no proxy or
  exactly one, and one shared limit behind more.
- The password sign-in limit is 20 attempts per 10 seconds per address, up from 3.
- Other limits, including password reset requests, keep their defaults.

## Decision: 20 attempts, not 3

20 matches the default burst of the app's own limiter (`AUTH_RATE_LIMIT_BURST`), so
an office can sign in together. The cost is that someone guessing passwords from
one address gets more attempts. `PASSWORD_SIGN_IN_LIMIT` holds the number.

## Fix

- `createAuth` takes `trustedProxies` and `clientIpHeader`, and sets the password sign-in limit.
- `resolveVisitorAddressSource` picks between the two sources.
- `TRUSTED_PROXY_IPS` is a new optional variable on the web app. It is environment-only, for the reason ADR-042 gives for `PKI_TRUSTED_PROXY_IPS`.
- `buildAuthRuntime` takes the environment instead of four values copied out of it.
- `docker-compose.prod.yml` passes `TRUSTED_PROXY_IPS` to `web`; it lists its variables
  one by one, so a value in `.env` alone would not have reached the app.
- `.env.example`, `.env.min.example.prod` and the AWS, AWS Lambda, Azure and Railway
  guides say when to set it, what to list, and when to leave it unset.

## Database & migrations

None.

## Tests

- **Regression**: `packages/adapters/src/auth/__tests__/sign-in-rate-limit.test.ts`.
- **Unit**: `parseTrustedProxies` and `resolveVisitorAddressSource` in `container-auth.test.ts`.
- **E2E**: none — the regression test is the guard.
