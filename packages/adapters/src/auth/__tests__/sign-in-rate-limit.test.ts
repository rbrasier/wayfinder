import { createDefaultAuthConfig } from "@wayfinder/domain";
import { describe, expect, it, vi } from "vitest";

// Better Auth reads NODE_ENV once, when it is imported: outside production it
// limits nothing and reports every caller as localhost.
vi.hoisted(() => {
  process.env.NODE_ENV = "production";
});

import { createDatabase } from "../../db/client";
import { createAuth, PASSWORD_SIGN_IN_LIMIT, type Auth, type CreateAuthOptions } from "../better-auth";
import { createSessionRevocationRegistry } from "../session-revocation";

// The limiter answers before the body is read, so an invalid body tells an
// admitted attempt (400) from a refused one (429) without a database.
const database = createDatabase("postgres://user:pass@127.0.0.1:1/wayfinder_test");

const authWith = (
  network: Pick<CreateAuthOptions, "trustedProxies" | "clientIpHeader">,
): Auth =>
  createAuth(database, {
    secret: "test-secret-value-at-least-32-chars-long",
    baseURL: "https://wayfinder.example.com",
    adminSeedEmail: undefined,
    authMethod: { type: "email-password" },
    authConfig: createDefaultAuthConfig(),
    sessionRevocations: createSessionRevocationRegistry(),
    ...network,
  });

const signIn = async (auth: Auth, headers: Record<string, string>): Promise<number> => {
  const response = await auth.handler(
    new Request("https://wayfinder.example.com/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://wayfinder.example.com",
        ...headers,
      },
      body: JSON.stringify({}),
    }),
  );
  return response.status;
};

const signInThrough = async (auth: Auth, chains: string[]): Promise<number[]> => {
  const statuses: number[] = [];
  for (const chain of chains) statuses.push(await signIn(auth, { "x-forwarded-for": chain }));
  return statuses;
};

const overLimit = PASSWORD_SIGN_IN_LIMIT.max + 1;
const chainsOf = (chain: (host: number) => string): string[] =>
  Array.from({ length: overLimit }, (_, index) => chain(index + 1));

// The limiter's store is shared by every instance in the process, so each test
// uses addresses no other test does.
describe("sign-in rate limit", () => {
  it("limits each visitor separately behind two proxies when they are trusted", async () => {
    const chains = chainsOf((host) => `203.0.113.${host}, 10.0.0.5`);

    const statuses = await signInThrough(authWith({ trustedProxies: ["10.0.0.0/8"] }), chains);

    expect(new Set(statuses)).toEqual(new Set([400]));
  });

  it("lets an office behind one address sign in together, then limits it", async () => {
    const chains = chainsOf(() => "198.51.100.7, 10.0.0.5");

    const statuses = await signInThrough(authWith({ trustedProxies: ["10.0.0.0/8"] }), chains);

    expect(statuses.slice(0, -1)).not.toContain(429);
    expect(statuses.at(-1)).toBe(429);
  });

  it("is not fooled by addresses the visitor adds to the header", async () => {
    const chains = chainsOf((host) => `192.0.2.${host}, 198.51.100.8, 10.0.0.5`);

    const statuses = await signInThrough(authWith({ trustedProxies: ["10.0.0.0/8"] }), chains);

    expect(statuses.at(-1)).toBe(429);
  });

  it("reads a single-address header when no proxies are listed", async () => {
    const chains = chainsOf((host) => `203.0.113.${host + 100}`);

    const statuses = await signInThrough(authWith({}), chains);

    expect(statuses).not.toContain(429);
  });

  // Railway's edge: two public addresses in X-Forwarded-For, neither of them
  // fixed, and the visitor's own in X-Real-IP.
  it("reads the platform's own header when one is named", async () => {
    const auth = authWith({ clientIpHeader: "x-real-ip" });
    const statuses: number[] = [];
    for (let host = 1; host <= overLimit; host += 1) {
      const visitor = `198.18.0.${host}`;
      statuses.push(
        await signIn(auth, { "x-forwarded-for": `${visitor}, 198.18.1.1`, "x-real-ip": visitor }),
      );
    }

    expect(statuses).not.toContain(429);
  });
});
