# OpenID Connect sign-in (v0.41.22)

## Approved change summary

Brings in the OIDC sign-in change set and finishes it. People can sign in through
any OpenID Connect provider an admin configures on the Authentication card
(Cognito, Keycloak, Okta, Auth0). A sign-in links to the account an admin already created with that address;
it never creates one.

- **Sign-in**: an enabled provider with an issuer, client ID and client secret
  turns on a "Sign in with <button label, default SSO>" button on `/login`. Endpoints
  and signing keys come from the issuer's discovery document; PKCE, id-token
  signature, audience and nonce are verified by Better Auth.
- **Linking needs a verified address**: OIDC is not a trusted linking provider.
  A sign-in links to the existing account only when the id token carries
  `email_verified: true` (boolean or the string `"true"`); anything else is
  refused with `account_not_linked`, and the account keeps its password. An
  address with no account is refused with `signup_disabled`.
- **Issuer pinned**: the id token's `iss` must equal the configured issuer. Better Auth
  verifies against whatever issuer discovery names; this closes that gap.
- **Precedence as Entra**: a link deletes the account's password and ends its
  other sessions, so the account is SSO-only from then on.
- **Scopes**: the extra scopes add to `openid email profile` instead of replacing
  them.
- **Misconfiguration is reported**: an enabled but partial setting, a non-URL
  issuer, or a plain-http issuer on a non-loopback host leaves OIDC off and logs
  `OpenID Connect sign-in is off: <reason>` once per auth rebuild. Plain http is accepted on
  `localhost`, `127.0.0.1` and `[::1]` only, for the mock provider.
- **Lockout guard counts OIDC when usable**: `isAtLeastOneMethodEnabled` takes
  the environment (`pkiTrustedProxies`, `oidcAllowedIssuers`), so an OIDC-only
  deployment can turn email/password and Entra off, and the setup wizard counts
  it as configured.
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
  prints the values to paste into the Authentication dialog.
- **Container size**: the startup side effects (bucket initialisation, admin and
  role seeding) moved to `container-startup.ts`, keeping `container.ts` under the
  800-line ceiling the OIDC wiring would otherwise have crossed.
- **Docs**: `.env.example`, `setup-aws.md` (Cognito), `setup-azure.md`,
  `recovering-admin-access.md`, and an amendment to ADR-034.

## Enhancement — admin-configured, not environment variables

Approved change summary (maintainer request on #437):

Moves the OIDC settings from `OIDC_*` environment variables into the database
`AuthConfig` row, beside Entra, email/password and PKI, so an admin sets OIDC up
on the Authentication dialog and changes apply on the next request with no
restart. One optional variable remains, `OIDC_ALLOWED_ISSUERS`, for deployments
that want to pin which issuers the dialog accepts.

- **Goal**: OIDC is turned on from Admin → Settings → Authentication, with no
  `.env` editing, the same way as Entra; a hardened deployment can still pin the
  issuer.
- **Business rules**: OIDC is offered only when `oidcEnabled` and issuer, client
  ID and secret are set and the issuer is acceptable (https, loopback http only,
  and in `OIDC_ALLOWED_ISSUERS` when set). Saving refuses an unacceptable issuer
  whenever one is stored, enabled or not. A blank secret keeps the stored one; it
  is never sent back. The lockout guard counts OIDC only when usable. Every save
  of the card is audit-logged as `settings.auth.updated`, secrets redacted.
- **UI**: an **OpenID Connect** checkbox in the Authentication dialog opens the
  redirect URI (read-only), issuer, client ID, client secret, extra scopes and
  button label; with an allowlist set, the allowed issuers are listed under the
  issuer field. The card summary shows OIDC On/Off with its issuer and secret
  state.
- **Database**: no migration — fields ride inside the existing
  `admin_system_settings` auth row; rows saved before read OIDC as off.
- **Risks**: an admin can now pick the issuer, so a compromised admin could point
  it at a provider they run; mitigated by the allowlist, the audit log and the
  https rule — the same trust level as Entra's tenant ID.
- **Out of scope**: a setup-wizard connectivity probe for OIDC; seeding from env.
- **Deviations**: PR #437 updated in place; reverses the original env-only
  choice, recorded in the ADR-034 amendment.

### Implementation

- Domain: `entities/oidc-sign-in.ts` — `OidcSettings`, defaults,
  `isOidcConfigured`, `normaliseOidcIssuer`, `oidcIssuerProblem` (https/loopback
  and allowlist), `isOidcUsable`. `AuthConfig` gains `oidcEnabled` and `oidc`;
  `SignInEnvironment.oidcSignIn` became `oidcAllowedIssuers`.
- Adapters: `parseAuthConfig` reads the OIDC block with defaults;
  `oidcProviderFor(authConfig, allowedIssuers)` resolves from the stored config;
  `parseOidcAllowedIssuers` reads the variable.
- Web: `buildAuthRuntime` resolves the provider at each auth rebuild and logs an
  unusable one; `settings-auth` takes, merges, validates and audits the OIDC
  block and returns it redacted with the redirect URI and allowlist;
  `enabledAuthMethods` reads the stored config. `container-oidc.ts` removed.
  Dialog: `oidc-settings-fields.tsx` plus `oidc-settings-model.ts`.
- `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_SCOPES` and
  `OIDC_DISPLAY_NAME` are gone from `env.ts`, `.env.example` and `e2e.yml`;
  `validate.sh` section 21 is back to Entra and Graph only.
- E2E: `enhance-oidc-sign-in.spec.ts` (group 1) now switches OIDC on through
  the Authentication dialog before each test.

## Enhancement — Test connection and a Keycloak-style mock

Approved change summary (maintainer request on #437):

Adds an OpenID Connect **Test connection** to the Authentication card and the
setup wizard, like Entra's, and a **Keycloak-shaped mock** on the shared mocks
server built on the Entra mock's pattern.

- **Probe (`auth-oidc`)**: skipped when off or incomplete; fails without a
  request when the issuer is not https or not in `OIDC_ALLOWED_ISSUERS`. Fetches
  `<issuer>/.well-known/openid-configuration` and fails if its `issuer` differs
  from the configured one, or it has no token endpoint or keys URL; fetches the
  JWKS and fails with no keys. Then redeems a made-up authorization code at the
  token endpoint with `client_secret_post` (as Better Auth's generic provider
  authenticates): `invalid_client` or HTTP 401 means the credentials were
  rejected, `invalid_grant` means they were accepted. Nobody is signed in; only
  the error code is ever reported, never a description or secret.
- **Wizard**: OIDC joins the enabled methods whose Test must pass (ADR-042 §5).
- **Mock**: `mocks/keycloak/realm.mjs` — issuer
  `http://localhost:4001/keycloak/realms/wayfinder`, Keycloak's
  `/protocol/openid-connect/auth|token|certs|logout` paths, the shared roster
  picker, RS256 id tokens with nonce and PKCE, and a fixed client
  (`wayfinder` / `mock-keycloak-secret`) checked before the code, so a wrong
  secret answers `invalid_client`. Printed by `restart.sh --with-mocks`. The
  RS256 key, JWKS and request helpers it shares with the generic mock moved to
  `mocks/oidc/shared.mjs`.
- **Out of scope**: a browser sign-in from the probe; `private_key_jwt` clients.

### Implementation

- Domain: `auth-oidc` added to `ConnectivityTarget` and `CONNECTIVITY_TARGETS`.
- Adapters: `health/oidc-connectivity-probe.ts` (`probeAuthOidc`), dispatched
  by `CompositeConnectivityTester` with `oidcAllowedIssuers`; `sanitizeCause`
  exported from `connectivity-probes.ts` for it.
- Web: container passes the allowlist to the tester; the card shows the
  OpenID Connect Test row when OIDC is on; the setup status reports
  `enabledMethods.oidc` and the wizard gates on it; "Test all" includes it.
- Mocks: `mocks/keycloak/realm.mjs` registered in `mocks/server.mjs`;
  `mocks/oidc/shared.mjs`; `mocks/oidc/provider.mjs` uses it.
- Tests: `oidc-connectivity-probe.test.ts` (14), `composite-connectivity-tester`
  (allowlist passed through, target list), domain `connectivity.test.ts`,
  `mocks/keycloak/realm.test.mjs` (12), generic mock tests unchanged and passing.
- E2E: `enhance-oidc-sign-in.spec.ts` runs the OpenID Connect Test against the
  Keycloak mock, expects it to pass, then saves a wrong secret and expects
  "rejected the client ID or secret", and restores the generic mock.

## Data

No migration. OIDC identities are `core_accounts` rows with `provider_id = 'oidc'`
in the existing table. OIDC settings live in the existing `admin_system_settings`
auth row (JSON); rows written before this change read OIDC as off. No seeds or
fixtures.

## Tests

- `oidc-provider.test.ts`: off / invalid / on resolution, partial settings,
  https and loopback rules, scope merging, the generic-oauth config (discovery,
  verified nonce-bound tokens, PKCE, no sign-up, post-logout redirect).
- `oidc-user-info.test.ts`: identity from the id token; only an explicit true
  verifies; wrong issuer, no email, no subject or no id token is refused.
- `better-auth.test.ts`: OIDC registered with sign-up off and not trusted for
  linking.
- `entra-precedence.test.ts`: an OIDC link deletes the password and sessions.
- `oidc-sign-in.test.ts`: defaults, completeness, issuer normalising, https,
  loopback and allowlist rules, usability.
- `runtime-config.test.ts`: the guard counts a usable OIDC, not an incomplete or
  disallowed one.
- `runtime-config-store.test.ts`: OIDC read from the row, and off for old rows.
- `settings-auth.test.ts`: `enabledAuthMethods` honours the switch and the
  allowlist; `getAuthConfig` redacts the secret; `setAuthConfig` stores, keeps a
  blank secret, keeps OIDC when omitted, defaults the label, refuses http and
  disallowed issuers, audits without secrets, and applies the lockout guard.
- `oidc-settings-model.test.ts`: dialog form mapping and completeness.
- `sso-sign-in-errors.test.ts`, `sign-out-destination.test.ts`,
  `container-startup.test.ts`.
- `mocks/oidc/provider.test.mjs`: discovery, signed tokens against the JWKS,
  nonce and `email_verified`, PKCE and one-time codes, logout redirect.
- E2E: `enhance-oidc-sign-in.spec.ts` (e2e policy group 1, auth session
  lifecycle) — a verified address links and retires the password, sign-out goes
  through the provider's logout, and an unverified address is refused with the
  password intact, with OIDC configured through the admin dialog first. Runs in
  CI.

## Known limitations

- One provider; no SAML, no just-in-time accounts (ADR-034 remains proposed).
- Providers that never send `email_verified`, or put the email only in the
  userinfo response, cannot link.
- The provider must have `<origin>/login` registered as a post-logout redirect,
  or it shows its own error page after sign-out.
- The e2e spec leaves OIDC on, so later specs in the run see the SSO button on
  `/login`.

## Version

0.41.21 → **0.41.22** (PATCH on release/alpha-3: new sign-in method and behaviour, no schema change).
`VERSION` and `package.json` match.
