import { createHash, createPublicKey, createVerify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formStructure, json, request, response } from "../test-support/http.mjs";
import { mock } from "./provider.mjs";

const ISSUER = "http://localhost:4001/oidc";
const REDIRECT_URI = "http://localhost:3000/api/auth/callback/oidc";
const VERIFIER = "a-code-verifier-that-is-long-enough-for-pkce-0123456789";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

const call = async (method, url, body = null) => {
  const res = response();
  await mock.handle(request(method, url, body), res);
  return res.recorded;
};

const claimsOf = (idToken) => JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));

const authorize = async (fields = {}) =>
  call(
    "POST",
    "/oidc/authorize",
    new URLSearchParams({
      redirect_uri: REDIRECT_URI,
      state: "st",
      nonce: "n-1",
      client_id: "mock-client",
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
      email: "Dana@Example.com",
      ...fields,
    }).toString(),
  );

const exchange = async (code, fields = {}) =>
  call(
    "POST",
    "/oidc/token",
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: VERIFIER,
      client_id: "mock-client",
      client_secret: "mock-secret",
      ...fields,
    }).toString(),
  );

const codeFrom = (recorded) => new URL(recorded.headers.Location).searchParams.get("code");

describe("discovery", () => {
  it("names this mock as the issuer and points every endpoint back at it", async () => {
    const document = json(await call("GET", "/oidc/.well-known/openid-configuration"));

    expect(document.issuer).toBe(ISSUER);
    for (const key of ["authorization_endpoint", "token_endpoint", "jwks_uri", "end_session_endpoint"]) {
      expect(document[key], key).toMatch(new RegExp(`^${ISSUER}/`));
    }
    expect(document.id_token_signing_alg_values_supported).toEqual(["RS256"]);
  });
});

describe("the sign-in form", () => {
  it("carries the request through in one well-formed form", async () => {
    const page = await call(
      "GET",
      `/oidc/authorize?redirect_uri=${encodeURIComponent(REDIRECT_URI)}&state=st&nonce=n-1&code_challenge=${CHALLENGE}`,
    );

    expect(page.statusCode).toBe(200);
    expect(formStructure(page.body)).toEqual({ opened: 1, swallowed: [], unclosed: false });
    expect(page.body).toContain(`value="${CHALLENGE}"`);
    expect(page.body).toContain('data-testid="mock-oidc-unverified"');
  });

  it("refuses a request with no redirect_uri", async () => {
    expect((await call("GET", "/oidc/authorize")).statusCode).toBe(400);
  });
});

describe("the code flow", () => {
  it("redirects back with a code and the state", async () => {
    const redirect = await authorize();
    const location = new URL(redirect.headers.Location);

    expect(redirect.statusCode).toBe(302);
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT_URI);
    expect(location.searchParams.get("state")).toBe("st");
  });

  // Better Auth verifies against the JWKS, so an unsigned token would fail sign-in.
  it("issues an id token signed by the published key", async () => {
    const token = json(await exchange(codeFrom(await authorize())));
    const [header, payload, signature] = token.id_token.split(".");
    const { keys } = json(await call("GET", "/oidc/jwks"));
    const key = createPublicKey({ key: keys[0], format: "jwk" });
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);

    expect(verifier.verify(key, Buffer.from(signature, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(header, "base64url").toString("utf8")).kid).toBe(keys[0].kid);
  });

  it("puts the identity, audience and nonce in the id token", async () => {
    const claims = claimsOf(json(await exchange(codeFrom(await authorize()))).id_token);

    expect(claims).toMatchObject({
      iss: ISSUER,
      aud: "mock-client",
      email: "dana@example.com",
      email_verified: true,
      nonce: "n-1",
    });
    expect(claims.sub).toMatch(/^[0-9a-f]{32}$/);
  });

  it("marks the address unverified when asked to", async () => {
    const claims = claimsOf(json(await exchange(codeFrom(await authorize({ unverified: "1" })))).id_token);

    expect(claims.email_verified).toBe(false);
  });

  it("refuses a code_verifier that does not match the challenge", async () => {
    const token = await exchange(codeFrom(await authorize()), { code_verifier: "wrong-verifier" });

    expect(token.statusCode).toBe(400);
    expect(json(token).error).toBe("invalid_grant");
  });

  it("refuses to redeem a code twice", async () => {
    const code = codeFrom(await authorize());
    await exchange(code);

    expect((await exchange(code)).statusCode).toBe(400);
  });
});

describe("logout", () => {
  it("returns to the post-logout redirect with the state", async () => {
    const recorded = await call(
      "GET",
      `/oidc/logout?id_token_hint=abc&post_logout_redirect_uri=${encodeURIComponent("http://localhost:3000/login")}&state=s2`,
    );

    expect(recorded.statusCode).toBe(302);
    expect(recorded.headers.Location).toBe("http://localhost:3000/login?state=s2");
  });

  it("never redirects to a non-http URL", async () => {
    const recorded = await call("GET", "/oidc/logout?post_logout_redirect_uri=javascript:alert(1)");

    expect(recorded.statusCode).toBe(200);
  });
});
