import type { Server } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import { SignJWT } from "jose";
import { API_CONTRACT, LINK_PROBLEM_HEADER, UI_CALLER_HEADER } from "@wayfinder/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isVerifiedUiCaller, requireUiCaller } from "./ui-caller.js";

const secret = "a-shared-secret-of-at-least-32-characters";
const servers: Server[] = [];

interface TokenOverrides {
  readonly claims?: Record<string, unknown>;
  readonly secret?: string;
  readonly expiresAt?: number;
  readonly audience?: string;
}

const tokenFor = ({ claims, audience, expiresAt, secret: key }: TokenOverrides = {}): Promise<string> =>
  new SignJWT({ method: "GET", path: "/api/x?a=1", contract: API_CONTRACT, ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("wayfinder-ui")
    .setAudience(audience ?? "wayfinder-backend")
    .setIssuedAt()
    .setExpirationTime(expiresAt ?? "60s")
    .sign(new TextEncoder().encode(key ?? secret));

const start = async () => {
  const handler = vi.fn((request: express.Request, response: express.Response) => {
    response.json({ verified: isVerifiedUiCaller(request) });
  });
  const app = express();
  app.use("/api", requireUiCaller(secret), handler);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (token?: string) =>
    fetch(`${origin}/api/x?a=1`, { headers: token ? { [UI_CALLER_HEADER]: token } : {} });
  return { call, handler };
};

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

describe("requireUiCaller", () => {
  it("lets a request signed for this method and path through, marked as verified", async () => {
    const { call } = await start();

    const response = await call(await tokenFor());

    expect(await response.json()).toEqual({ verified: true });
  });

  it.each([
    ["missing", async () => undefined],
    ["not a token", async () => "%%%"],
    ["signed with another key", () => tokenFor({ secret: "another-secret-of-at-least-32-characters" })],
    ["expired", () => tokenFor({ expiresAt: Math.floor(Date.now() / 1000) - 120 })],
    ["for another path", () => tokenFor({ claims: { path: "/api/y" } })],
    ["for another method", () => tokenFor({ claims: { method: "POST" } })],
    ["for another service", () => tokenFor({ audience: "someone-else" })],
    ["without a contract", () => tokenFor({ claims: { contract: undefined } })],
  ])("answers 401 and runs nothing when the token is %s", async (_case, makeToken) => {
    const { call, handler } = await start();

    const response = await call(await makeToken());

    expect(response.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it("answers 409 naming both contracts, and runs nothing, when they differ", async () => {
    const { call, handler } = await start();

    const response = await call(await tokenFor({ claims: { contract: API_CONTRACT + 1 } }));

    expect(response.status).toBe(409);
    expect(JSON.parse(response.headers.get(LINK_PROBLEM_HEADER)!)).toEqual({
      kind: "contract-mismatch",
      uiContract: API_CONTRACT + 1,
      backendContract: API_CONTRACT,
    });
    expect(handler).not.toHaveBeenCalled();
  });
});
