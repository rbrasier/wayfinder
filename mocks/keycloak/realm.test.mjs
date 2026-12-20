import { createHash, createPublicKey, createVerify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FEATURED_EMAILS, roster } from "../directory/roster.mjs";
import { formStructure, json, request, response } from "../test-support/http.mjs";
import { CLIENT_ID, CLIENT_SECRET, mock } from "./realm.mjs";

const REALM = "/keycloak/realms/wayfinder";
const ISSUER = `http://localhost:4001${REALM}`;
const OIDC = `${REALM}/protocol/openid-connect`;
const REDIRECT_URI = "http://localhost:3000/api/auth/callback/oidc";
const VERIFIER = "a-code-verifier-that-is-long-enough-for-pkce-0123456789";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const someone = roster[0];

const call = async (method, url, body = null, headers = {}) => {
  const res = response();
  await mock.handle(request(method, url, body, headers), res);
  return res.recorded;
};

const claimsOf = (idToken) => JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));

const authorize = async (email = someone.email) =>
  call(
    "POST",
    `${OIDC}/auth`,
    new URLSearchParams({
      redirect_uri: REDIRECT_URI,
      state: "st",
      nonce: "n-1",
      client_id: CLIENT_ID,
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
      email,
    }).toString(),
  );

const codeFrom = (recorded) => new URL(recorded.headers.Location).searchParams.get("code");

const exchange = async (code, fields = {}, headers = {}) =>
  call(
    "POST",
    `${OIDC}/token`,
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: VERIFIER,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      ...fields,
    }).toString(),
    headers,
  );

describe("discovery", () => {
  it("uses Keycloak's realm issuer and endpoint paths", async () => {
    const document = json(await call("GET", `${REALM}/.well-known/openid-configuration`));

    expect(document.issuer).toBe(ISSUER);
    expect(document.authorization_endpoint).toBe(`${ISSUER}/protocol/openid-connect/auth`);
    expect(document.token_endpoint).toBe(`${ISSUER}/protocol/openid-connect/token`);
    expect(document.jwks_uri).toBe(`${ISSUER}/protocol/openid-connect/certs`);
    expect(document.end_session_endpoint).toBe(`${ISSUER}/protocol/openid-connect/logout`);
  });

  it("publishes an RS256 signing key", async () => {
    const { keys } = json(await call("GET", `${OIDC}/certs`));

    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kty: "RSA", alg: "RS256", use: "sig" });
  });
});

describe("the identity picker", () => {
  // The same roster as the Entra mock, mock Graph and HR upload, so whoever
  // signs in here matches a person everywhere else.
  it("offers the shared roster, featured people first, in one well-formed form", async () => {
    const page = await call(
      "GET",
      `${OIDC}/auth?redirect_uri=${encodeURIComponent(REDIRECT_URI)}&state=st&nonce=n-1&code_challenge=${CHALLENGE}`,
    );

    expect(page.statusCode).toBe(200);
    expect(formStructure(page.body)).toEqual({ opened: 1, swallowed: [], unclosed: false });
    expect(page.body.match(/data-testid="mock-keycloak-identity"/g)).toHaveLength(roster.length);
    expect(page.body.indexOf(FEATURED_EMAILS[0])).toBeLessThan(page.body.indexOf("</ul>"));
    expect(page.body).toContain(`value="${CHALLENGE}"`);
  });

  it("refuses a request with no redirect_uri", async () => {
    expect((await call("GET", `${OIDC}/auth`)).statusCode).toBe(400);
  });

  it("refuses an address that is not on the roster", async () => {
    expect((await authorize("nobody@example.com")).statusCode).toBe(400);
  });
});

describe("the token endpoint", () => {
  it("issues an id token signed by the published key, for the picked person", async () => {
    const token = json(await exchange(codeFrom(await authorize())));
    const [header, payload, signature] = token.id_token.split(".");
    const { keys } = json(await call("GET", `${OIDC}/certs`));
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);

    expect(verifier.verify(createPublicKey({ key: keys[0], format: "jwk" }), Buffer.from(signature, "base64url"))).toBe(true);
    expect(claimsOf(token.id_token)).toMatchObject({
      iss: ISSUER,
      aud: CLIENT_ID,
      azp: CLIENT_ID,
      email: someone.email,
      email_verified: true,
      name: someone.name,
      nonce: "n-1",
    });
  });

  it("accepts the client credentials as HTTP Basic too", async () => {
    const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64");
    const token = await exchange(
      codeFrom(await authorize()),
      { client_id: "", client_secret: "" },
      { authorization: `Basic ${basic}` },
    );

    expect(token.statusCode).toBe(200);
  });

  // Checked before the code, as a real server does: this ordering is what lets
  // Wayfinder's Test connection tell a bad secret from a bad code.
  it("answers invalid_client for a wrong secret, whatever the code", async () => {
    const token = await exchange("not-a-real-code", { client_secret: "wrong" });

    expect(token.statusCode).toBe(401);
    expect(json(token).error).toBe("invalid_client");
  });

  it("answers invalid_grant for an unknown code with good credentials", async () => {
    const token = await exchange("not-a-real-code");

    expect(token.statusCode).toBe(400);
    expect(json(token).error).toBe("invalid_grant");
  });

  it("refuses a code_verifier that does not match the challenge", async () => {
    const token = await exchange(codeFrom(await authorize()), { code_verifier: "wrong-verifier" });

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
      `${OIDC}/logout?post_logout_redirect_uri=${encodeURIComponent("http://localhost:3000/login")}&state=s2`,
    );

    expect(recorded.statusCode).toBe(302);
    expect(recorded.headers.Location).toBe("http://localhost:3000/login?state=s2");
  });
});
