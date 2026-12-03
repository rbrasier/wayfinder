# OpenID Connect sign-in (v0.41.21)

## Approved change summary

Brings in the OIDC sign-in change set and finishes it. People can sign in through
any OpenID Connect provider set in the environment (Cognito, Keycloak, Okta,
Auth0). A sign-in links to the account an admin already created with that address;
it never creates one.

- **Sign-in**: `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` turn on a
  "Sign in with <`OIDC_DISPLAY_NAME`, default SSO>" button on `/login`. Endpoints
  and signing keys come from the issuer's discovery document; PKCE, id-token
  signature, audience and nonce are verified by Better Auth.
- **Linking needs a verified address**: OIDC is not a trusted linking provider.
  A sign-in links to the existing account only when the id token carries
  `email_verified: true` (boolean or the string `"true"`); anything else is
  refused with `account_not_linked`, and the account keeps its password. An
  address with no account is refused with `signup_disabled`.
- **Issuer pinned**: the id token's `iss` must equal `OIDC_ISSUER`. Better Auth
  verifies against whatever issuer discovery names; this closes that gap.
- **Precedence as Entra**: a link deletes the account's password and ends its
  other sessions, so the account is SSO-only from then on.
- **Scopes**: `OIDC_SCOPES` adds to `openid email profile` instead of replacing
  them.
- **Misconfiguration is reported**: a partial setting, a non-URL issuer, or a
  plain-http issuer on a non-loopback host leaves OIDC off and logs
  `OIDC sign-in is off: <reason>` once at boot. Plain http is accepted on
  `localhost`, `127.0.0.1` and `[::1]` only, for the mock provider.
- **Lockout guard counts OIDC**: `isAtLeastOneMethodEnabled` takes the
  environment (`pkiTrustedProxies`, `oidcSignIn`), so an OIDC-only deployment can
  turn email/password and Entra off, and the setup wizard counts it as configured.
- **Provider sign-out**: signing out of an account that has an OIDC identity
  goes to the provider's `end_session_endpoint` with `id_token_hint` and
  `post_logout_redirect_uri=<origin>/login`. Sign-out now asks Better Auth for
  the destination (`disableRedirect`) and navigates once, instead of racing its
  client redirect with its own `/login`. Accounts without an OIDC identity, Entra
  included, sign out exactly as before.
- **Error copy**: `signup_disabled` says there is no Wayfinder account yet;
  `account_not_linked` says the provider has not verified the address; anything
  else gets a fixed fallback. The URL's code is never rendered.
- **Mock provider**: `mocks/oidc/provider.mjs` at `:4001/oidc` — discovery,
  JWKS, a sign-in form with a "not verified" option, RS256-signed id tokens with
  nonce, PKCE-checked token exchange, end-session. `restart.sh --with-mocks`
  prints the three values to put in `.env`; it exports none of them, and
  `validate.sh` section 21 now enforces that for `OIDC_*` too.
- **Container size**: the startup side effects (bucket initialisation, admin and
  role seeding) moved to `container-startup.ts`, keeping `container.ts` under the
  800-line ceiling the OIDC wiring would otherwise have crossed.
- **Docs**: `.env.example`, `setup-aws.md` (Cognito), `setup-azure.md`,
  `recovering-admin-access.md`, and an amendment to ADR-034.

## Data

No migration. OIDC identities are `core_accounts` rows with `provider_id = 'oidc'`
in the existing table. No seeds, fixtures or new JSON keys.

## Tests

- `oidc-provider.test.ts`: off / invalid / on resolution, partial settings,
  https and loopback rules, scope merging, the generic-oauth config (discovery,
  verified nonce-bound tokens, PKCE, no sign-up, post-logout redirect).
- `oidc-user-info.test.ts`: identity from the id token; only an explicit true
  verifies; wrong issuer, no email, no subject or no id token is refused.
- `better-auth.test.ts`: OIDC registered with sign-up off and not trusted for
  linking.
- `entra-precedence.test.ts`: an OIDC link deletes the password and sessions.
- `runtime-config.test.ts`: the guard counts a configured OIDC sign-in.
- `settings-auth.test.ts`: `enabledAuthMethods` returns `oidc` and its label;
  `setAuthConfig` accepts an OIDC-only configuration and refuses one with no
  method.
- `container-oidc.test.ts`: display name default, silent off, logged invalid.
- `sso-sign-in-errors.test.ts`, `sign-out-destination.test.ts`,
  `container-startup.test.ts`.
- `mocks/oidc/provider.test.mjs`: discovery, signed tokens against the JWKS,
  nonce and `email_verified`, PKCE and one-time codes, logout redirect.
- E2E: `enhance-oidc-sign-in.spec.ts` (e2e policy group 1, auth session
  lifecycle) — a verified address links and retires the password, sign-out goes
  through the provider's logout, and an unverified address is refused with the
  password intact. Runs in CI; `e2e.yml` sets the `OIDC_*` values for the main
  suite.

## Known limitations

- One provider, configured in the environment only; no SAML, no admin settings
  card, no just-in-time accounts (ADR-034 remains proposed).
- Providers that never send `email_verified`, or put the email only in the
  userinfo response, cannot link.
- The provider must have `<origin>/login` registered as a post-logout redirect,
  or it shows its own error page after sign-out.
- The admin Authentication card does not show whether OIDC is on; the login page
  and the boot log do.
- In the e2e run OIDC is on for every spec in the main suite, so `/login` always
  shows the SSO button there.

## Version

0.41.20 → **0.41.21** (PATCH on release/alpha-3: new sign-in method and behaviour, no schema change).
`VERSION` and `package.json` match.
