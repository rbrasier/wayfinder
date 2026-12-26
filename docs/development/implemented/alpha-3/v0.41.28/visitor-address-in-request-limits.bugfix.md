# Use one trusted visitor address for the request limits (v0.41.28)

- **Base**: `release/alpha-3`
- **Version**: PATCH 0.41.27 → 0.41.28
- **Source issue**: none. Follow-up to v0.41.27.

## Root cause

Two limiters guard sign-in: Better Auth's own, and the app's (`AUTH_RATE_LIMIT_BURST`),
which also guards first-run setup. v0.41.27 gave Better Auth a trusted way to read the
visitor's address. The app's limiter kept its own reader, which took a part of
`X-Forwarded-For` that does not come from the deployment's proxies.

## Reproduction

`api/auth/[...all]/route.test.ts` against 0.41.27: the limit is not applied.

## Rules, as now enforced

- The app's limiter reads the address from the same place as Better Auth's:
  `TRUSTED_PROXY_IPS` if set, otherwise Railway's own header on Railway.
- With neither, it uses only the last `X-Forwarded-For` entry, the one the nearest
  proxy added. That is the visitor with one proxy. Behind more, it is the outer
  proxy, so visitors who arrive through the same one share an allowance until
  `TRUSTED_PROXY_IPS` is set.
- An IPv6 network (/64) counts as one visitor, and a port after an IPv4 address is
  ignored.
- Requests whose address cannot be read share one allowance.

## Fix

- `resolveVisitorAddress` in the adapters package replaces `clientIpFromHeaders`. The
  auth route and first-run setup call it through the container.
- No new environment variable.
- `SECURITY.md` says visitors should reach `web` only through a proxy.

## Database & migrations

None.

## Tests

- **Regression**: `apps/web/src/app/api/auth/[...all]/route.test.ts`.
- **Unit**: `packages/adapters/src/auth/__tests__/visitor-address.test.ts`.
- **E2E**: none — the regression test is the guard.
