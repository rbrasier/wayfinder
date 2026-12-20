// Pieces every mock OpenID Connect provider needs: a real RS256 signing key
// (Better Auth verifies id tokens against the discovery JWKS), request and
// response helpers, PKCE, and the end-session redirect. Used by the generic
// mock at /oidc and the Keycloak-style mock at /keycloak.

import { createHash, createSign, generateKeyPairSync, randomUUID } from "node:crypto";

// A key pair made at startup, so nothing signed here outlives the process.
export const createSigningKey = (keyIdPrefix) => {
  const keyId = `${keyIdPrefix}-${randomUUID()}`;
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const base64url = (input) => Buffer.from(input).toString("base64url");

  const signIdToken = (claims) => {
    const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: keyId }));
    const payload = base64url(JSON.stringify(claims));
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${payload}`);
    return `${header}.${payload}.${signer.sign(privateKey).toString("base64url")}`;
  };

  const jwks = () => ({
    keys: [{ ...publicKey.export({ format: "jwk" }), kid: keyId, alg: "RS256", use: "sig" }],
  });

  return { signIdToken, jwks };
};

export const escapeHtml = (value) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

export const sendJson = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

export const isHttpUrl = (value) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

export const challengeFor = (verifier) => createHash("sha256").update(verifier).digest("base64url");

// RP-initiated logout: back to post_logout_redirect_uri with the state, or a
// plain page when there is nowhere safe to send the browser.
export const redirectAfterLogout = (res, url, signedOutText) => {
  const returnTo = url.searchParams.get("post_logout_redirect_uri");
  if (!returnTo || !isHttpUrl(returnTo)) {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end(signedOutText);
    return;
  }
  const location = new URL(returnTo);
  const state = url.searchParams.get("state");
  if (state) location.searchParams.set("state", state);
  res.writeHead(302, { Location: location.toString() });
  res.end();
};
