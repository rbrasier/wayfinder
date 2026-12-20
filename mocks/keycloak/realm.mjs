// Mock Keycloak realm, mounted at /keycloak on the shared mocks server.
//
// A second OpenID Connect provider beside the generic one at /oidc, shaped like
// a real product: Keycloak's realm issuer and endpoint paths, a fixed client
// whose secret is really checked, and the Entra mock's roster picker, so the
// person who signs in matches the mock Graph and HR upload. Point Wayfinder's
// Authentication dialog at it:
//
//   Issuer URL     http://localhost:4001/keycloak/realms/wayfinder
//   Client ID      wayfinder
//   Client secret  mock-keycloak-secret
//
//   GET  /keycloak/realms/wayfinder/.well-known/openid-configuration → discovery
//   GET  …/protocol/openid-connect/certs   → the public signing key
//   GET  …/protocol/openid-connect/auth    → identity picker
//   POST …/protocol/openid-connect/auth    → picker submission, redirects back with a code
//   POST …/protocol/openid-connect/token   → id_token for the code (client and PKCE checked)
//   GET  …/protocol/openid-connect/logout  → end session, back to post_logout_redirect_uri
//
// The token endpoint checks the client before the code, as a real server does,
// so a wrong secret answers invalid_client even with a made-up code — which is
// what Wayfinder's Test connection relies on. Never wire this to anything real.

import { createHash, randomUUID } from "node:crypto";
import { FEATURED_EMAILS, findEmployeeByEmail, roster } from "../directory/roster.mjs";
import {
  challengeFor,
  createSigningKey,
  escapeHtml,
  isHttpUrl,
  readBody,
  redirectAfterLogout,
  sendJson,
} from "../oidc/shared.mjs";

const REALM_PATH = "/keycloak/realms/wayfinder";
const OIDC_PATH = "/protocol/openid-connect";
export const CLIENT_ID = "wayfinder";
export const CLIENT_SECRET = "mock-keycloak-secret";

const { signIdToken, jwks } = createSigningKey("mock-keycloak");

// Cleared on restart — a dev-only store keyed by the authorization code.
const pendingCodes = new Map();

// Keycloak's sub is the user's UUID; derive one so it survives a restart.
const subjectFor = (email) => {
  const digest = createHash("sha256").update(`keycloak|${email}`).digest("hex");
  return [digest.slice(0, 8), digest.slice(8, 12), digest.slice(12, 16), digest.slice(16, 20), digest.slice(20, 32)].join("-");
};

const CARRIED_PARAMETERS = ["redirect_uri", "state", "nonce", "client_id", "code_challenge", "code_challenge_method"];

const pickerEmployees = () => {
  const featured = FEATURED_EMAILS.map(findEmployeeByEmail).filter(Boolean);
  const featuredEmails = new Set(featured.map((employee) => employee.email));
  return [...featured, ...roster.filter((employee) => !featuredEmails.has(employee.email))];
};

const identityRow = (employee) => `<li>
      <button type="submit" name="email" value="${escapeHtml(employee.email)}" data-testid="mock-keycloak-identity">
        <span class="who">${escapeHtml(employee.name)} — ${escapeHtml(employee.email)}</span>
        <span class="role">${escapeHtml(employee.jobTitle)} · ${escapeHtml(employee.businessUnit)}</span>
      </button>
    </li>`;

const pickerPage = (parameters) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Mock Keycloak — sign in to wayfinder</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 34rem; margin: 3rem auto; padding: 0 1rem; }
    h1 { font-size: 1.25rem; }
    .hint { color: #666; font-size: 0.85rem; }
    ul { list-style: none; padding: 0; max-height: 26rem; overflow-y: auto; border: 1px solid #ddd; border-radius: 0.4rem; }
    li { margin: 0; border-bottom: 1px solid #eee; }
    li button { width: 100%; text-align: left; padding: 0.5rem 0.8rem; cursor: pointer; background: none; border: 0; display: block; font: inherit; }
    li button:hover { background: #eef2ff; }
    .who { display: block; }
    .role { display: block; color: #666; font-size: 0.8rem; }
  </style>
</head>
<body>
  <h1>Mock Keycloak — realm <code>wayfinder</code></h1>
  <p class="hint">Not a real identity provider. The ${roster.length} people below are the same
  roster the mock Entra ID, mock Graph and mock HR upload serve; every address is verified.</p>
  <form method="post">
    ${CARRIED_PARAMETERS.map(
      (name) => `<input type="hidden" name="${name}" value="${escapeHtml(parameters.get(name) ?? "")}" />`,
    ).join("\n    ")}
    <ul>
      ${pickerEmployees().map(identityRow).join("\n")}
    </ul>
  </form>
</body>
</html>`;

const sendText = (res, status, text) => {
  res.writeHead(status, { "Content-Type": "text/plain" });
  res.end(text);
};

const handleAuthorizeGet = (res, url) => {
  const redirectUri = url.searchParams.get("redirect_uri");
  if (!redirectUri || !isHttpUrl(redirectUri)) {
    sendText(res, 400, "missing or invalid redirect_uri");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(pickerPage(url.searchParams));
};

const handleAuthorizePost = async (req, res) => {
  const form = new URLSearchParams(await readBody(req));
  const redirectUri = form.get("redirect_uri");
  const employee = findEmployeeByEmail(form.get("email") ?? "");
  if (!redirectUri || !isHttpUrl(redirectUri) || !employee) {
    sendText(res, 400, "missing redirect_uri, or the address is not on the roster");
    return;
  }

  const code = randomUUID();
  pendingCodes.set(code, {
    employee,
    nonce: form.get("nonce") || null,
    redirectUri,
    codeChallenge: form.get("code_challenge") || null,
  });

  const location = new URL(redirectUri);
  location.searchParams.set("code", code);
  const state = form.get("state");
  if (state) location.searchParams.set("state", state);
  res.writeHead(302, { Location: location.toString() });
  res.end();
};

// client_secret_basic or client_secret_post, as Keycloak accepts either.
const clientCredentialsOf = (req, form) => {
  const authorization = req.headers.authorization ?? "";
  if (authorization.startsWith("Basic ")) {
    const decoded = Buffer.from(authorization.slice("Basic ".length), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    return { clientId: decoded.slice(0, separator), clientSecret: decoded.slice(separator + 1) };
  }
  return { clientId: form.get("client_id") ?? "", clientSecret: form.get("client_secret") ?? "" };
};

const handleToken = async (req, res, issuer) => {
  const form = new URLSearchParams(await readBody(req));
  const { clientId, clientSecret } = clientCredentialsOf(req, form);
  if (clientId !== CLIENT_ID || clientSecret !== CLIENT_SECRET) {
    sendJson(res, 401, { error: "invalid_client", error_description: "Invalid client or Invalid client credentials" });
    return;
  }

  const code = form.get("code");
  const pending = code ? pendingCodes.get(code) : undefined;
  if (form.get("grant_type") !== "authorization_code" || !pending) {
    sendJson(res, 400, { error: "invalid_grant", error_description: "Code not valid" });
    return;
  }
  pendingCodes.delete(code);

  if (form.get("redirect_uri") && form.get("redirect_uri") !== pending.redirectUri) {
    sendJson(res, 400, { error: "invalid_grant", error_description: "Incorrect redirect_uri" });
    return;
  }
  const verifier = form.get("code_verifier");
  if (pending.codeChallenge && (!verifier || challengeFor(verifier) !== pending.codeChallenge)) {
    sendJson(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed" });
    return;
  }

  const { employee } = pending;
  const issuedAt = Math.floor(Date.now() / 1000);
  const idToken = signIdToken({
    iss: issuer,
    aud: CLIENT_ID,
    azp: CLIENT_ID,
    sub: subjectFor(employee.email),
    typ: "ID",
    email: employee.email,
    email_verified: true,
    name: employee.name,
    preferred_username: employee.email,
    ...(pending.nonce ? { nonce: pending.nonce } : {}),
    iat: issuedAt,
    auth_time: issuedAt,
    exp: issuedAt + 300,
  });

  sendJson(res, 200, {
    token_type: "Bearer",
    scope: "openid email profile",
    expires_in: 300,
    access_token: `mock-keycloak-access-${randomUUID()}`,
    id_token: idToken,
  });
};

const discoveryDocument = (issuer) => ({
  issuer,
  authorization_endpoint: `${issuer}${OIDC_PATH}/auth`,
  token_endpoint: `${issuer}${OIDC_PATH}/token`,
  jwks_uri: `${issuer}${OIDC_PATH}/certs`,
  end_session_endpoint: `${issuer}${OIDC_PATH}/logout`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code"],
  scopes_supported: ["openid", "email", "profile"],
  subject_types_supported: ["public"],
  id_token_signing_alg_values_supported: ["RS256"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
});

async function handle(req, res) {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  if (!url.pathname.startsWith(REALM_PATH)) {
    sendText(res, 404, "realm not found");
    return;
  }
  const issuer = `${url.origin}${REALM_PATH}`;
  const endpoint = url.pathname.slice(REALM_PATH.length);

  if (endpoint === "/.well-known/openid-configuration" && req.method === "GET") {
    sendJson(res, 200, discoveryDocument(issuer));
    return;
  }
  if (endpoint === `${OIDC_PATH}/certs` && req.method === "GET") {
    sendJson(res, 200, jwks());
    return;
  }
  if (endpoint === `${OIDC_PATH}/auth` && req.method === "GET") {
    handleAuthorizeGet(res, url);
    return;
  }
  if (endpoint === `${OIDC_PATH}/auth` && req.method === "POST") {
    await handleAuthorizePost(req, res);
    return;
  }
  if (endpoint === `${OIDC_PATH}/token` && req.method === "POST") {
    await handleToken(req, res, issuer);
    return;
  }
  if (endpoint === `${OIDC_PATH}/logout` && req.method === "GET") {
    redirectAfterLogout(res, url, "signed out of the mock Keycloak realm");
    return;
  }

  sendText(res, 404, "not found");
}

export const mock = {
  path: "/keycloak",
  label: "keycloak (mock Keycloak realm 'wayfinder', OpenID Connect)",
  handle,
};
