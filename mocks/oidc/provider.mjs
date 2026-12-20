// Mock OpenID Connect provider, mounted at /oidc on the shared mocks server.
//
// Stands in for any standards-following provider (Cognito, Keycloak, Okta,
// Auth0) behind Wayfinder's OIDC sign-in. Unlike the Entra mock, Better Auth
// verifies this provider's id tokens against the discovery JWKS and nonce, so
// every token here is really RS256-signed with a key made at startup.
//
//   GET  /oidc/.well-known/openid-configuration  → discovery
//   GET  /oidc/jwks                              → the public signing key
//   GET  /oidc/authorize                         → sign-in form (any address)
//   POST /oidc/authorize                         → submission, redirects back with a code
//   POST /oidc/token                             → id_token for the code (PKCE checked)
//   GET  /oidc/logout                            → end session, back to post_logout_redirect_uri
//
// Point the app at it from the Authentication dialog: issuer
// http://localhost:4001/oidc and any client id and secret. Never wire this to anything real.

import { createHash, createSign, generateKeyPairSync, randomUUID } from "node:crypto";

const BASE_PATH = "/oidc";
const KEY_ID = `mock-oidc-${randomUUID()}`;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

// Cleared on restart — a dev-only store keyed by the authorization code.
const pendingCodes = new Map();

const base64url = (input) => Buffer.from(input).toString("base64url");

const signIdToken = (claims) => {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: KEY_ID }));
  const payload = base64url(JSON.stringify(claims));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(privateKey).toString("base64url")}`;
};

// A provider's subject is opaque and stable; derive it so it survives a restart.
const subjectFor = (email) => createHash("sha256").update(`oidc|${email}`).digest("hex").slice(0, 32);

const escapeHtml = (value) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

const sendJson = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

const isHttpUrl = (value) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

// The request parameters the form carries through to the code.
const CARRIED_PARAMETERS = ["redirect_uri", "state", "nonce", "client_id", "code_challenge", "code_challenge_method"];

const signInPage = (parameters) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Mock OIDC provider — sign in</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 28rem; margin: 4rem auto; }
    label { display: block; margin: 0.75rem 0; }
    input[type="email"] { width: 100%; padding: 0.4rem; }
  </style>
</head>
<body>
  <h1>Mock OIDC provider</h1>
  <p>Sign in as any address. Local development and tests only.</p>
  <form method="post">
    ${CARRIED_PARAMETERS.map(
      (name) => `<input type="hidden" name="${name}" value="${escapeHtml(parameters.get(name) ?? "")}" />`,
    ).join("\n    ")}
    <label>Email
      <input type="email" name="email" required data-testid="mock-oidc-email" />
    </label>
    <label>
      <input type="checkbox" name="unverified" value="1" data-testid="mock-oidc-unverified" />
      The provider has not verified this address (email_verified: false)
    </label>
    <button type="submit" data-testid="mock-oidc-submit">Sign in</button>
  </form>
</body>
</html>`;

const handleAuthorizeGet = (res, url) => {
  const redirectUri = url.searchParams.get("redirect_uri");
  if (!redirectUri || !isHttpUrl(redirectUri)) {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("missing or invalid redirect_uri");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(signInPage(url.searchParams));
};

const handleAuthorizePost = async (req, res) => {
  const form = new URLSearchParams(await readBody(req));
  const redirectUri = form.get("redirect_uri");
  const email = form.get("email");
  if (!redirectUri || !isHttpUrl(redirectUri) || !email) {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("missing redirect_uri or email");
    return;
  }

  const code = randomUUID();
  pendingCodes.set(code, {
    email: email.trim().toLowerCase(),
    unverified: form.get("unverified") === "1",
    nonce: form.get("nonce") || null,
    clientId: form.get("client_id") ?? "",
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

const challengeFor = (verifier) => createHash("sha256").update(verifier).digest("base64url");

const handleToken = async (req, res, issuer) => {
  const form = new URLSearchParams(await readBody(req));
  const code = form.get("code");
  const pending = code ? pendingCodes.get(code) : undefined;
  if (form.get("grant_type") !== "authorization_code" || !pending) {
    sendJson(res, 400, { error: "invalid_grant", error_description: "unknown or reused code" });
    return;
  }
  pendingCodes.delete(code);

  if (form.get("redirect_uri") && form.get("redirect_uri") !== pending.redirectUri) {
    sendJson(res, 400, { error: "invalid_grant", error_description: "redirect_uri does not match" });
    return;
  }
  const verifier = form.get("code_verifier");
  if (pending.codeChallenge && (!verifier || challengeFor(verifier) !== pending.codeChallenge)) {
    sendJson(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed" });
    return;
  }

  const issuedAt = Math.floor(Date.now() / 1000);
  const idToken = signIdToken({
    iss: issuer,
    aud: pending.clientId,
    sub: subjectFor(pending.email),
    email: pending.email,
    email_verified: !pending.unverified,
    name: pending.email,
    ...(pending.nonce ? { nonce: pending.nonce } : {}),
    iat: issuedAt,
    nbf: issuedAt,
    exp: issuedAt + 3600,
  });

  sendJson(res, 200, {
    token_type: "Bearer",
    scope: "openid email profile",
    expires_in: 3600,
    access_token: `mock-oidc-access-${randomUUID()}`,
    id_token: idToken,
  });
};

const handleLogout = (res, url) => {
  const returnTo = url.searchParams.get("post_logout_redirect_uri");
  if (!returnTo || !isHttpUrl(returnTo)) {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("signed out of the mock OIDC provider");
    return;
  }
  const location = new URL(returnTo);
  const state = url.searchParams.get("state");
  if (state) location.searchParams.set("state", state);
  res.writeHead(302, { Location: location.toString() });
  res.end();
};

const discoveryDocument = (issuer) => ({
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/token`,
  jwks_uri: `${issuer}/jwks`,
  end_session_endpoint: `${issuer}/logout`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code"],
  scopes_supported: ["openid", "email", "profile"],
  subject_types_supported: ["public"],
  id_token_signing_alg_values_supported: ["RS256"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
});

async function handle(req, res) {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const issuer = `${url.origin}${BASE_PATH}`;
  const endpoint = url.pathname.slice(BASE_PATH.length);

  if (endpoint === "/.well-known/openid-configuration" && req.method === "GET") {
    sendJson(res, 200, discoveryDocument(issuer));
    return;
  }
  if (endpoint === "/jwks" && req.method === "GET") {
    sendJson(res, 200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: KEY_ID, alg: "RS256", use: "sig" }] });
    return;
  }
  if (endpoint === "/authorize" && req.method === "GET") {
    handleAuthorizeGet(res, url);
    return;
  }
  if (endpoint === "/authorize" && req.method === "POST") {
    await handleAuthorizePost(req, res);
    return;
  }
  if (endpoint === "/token" && req.method === "POST") {
    await handleToken(req, res, issuer);
    return;
  }
  if (endpoint === "/logout" && req.method === "GET") {
    handleLogout(res, url);
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("not found");
}

export const mock = {
  path: BASE_PATH,
  label: "oidc (mock OpenID Connect provider)",
  handle,
};
