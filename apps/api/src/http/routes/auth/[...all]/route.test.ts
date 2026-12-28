import { InMemoryRateLimiter, resolveVisitorAddress, SystemClock } from "@wayfinder/adapters";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { container } = vi.hoisted(() => ({ container: {} as Record<string, unknown> }));
vi.mock("#api/lib/container", () => ({ getContainer: () => container }));

import { POST } from "./route";

const BURST = 3;

const signInWith = (headers: Record<string, string>): Promise<Response> =>
  POST(
    new Request("https://wayfinder.example.com/api/auth/sign-in/email", { method: "POST", headers }),
  );

describe("auth route rate limit", () => {
  beforeEach(() => {
    container.services = {
      authRateLimiter: new InMemoryRateLimiter(
        { capacity: BURST, refillPerSecond: 0.001 },
        100,
        new SystemClock(),
      ),
    };
    container.getVisitorAddress = (headers: Headers) => resolveVisitorAddress(headers, {});
    container.getAuth = async () => ({ handler: async () => new Response("ok") });
  });

  it("still limits a visitor who sends a different made-up address each time", async () => {
    const statuses: number[] = [];
    for (let attempt = 1; attempt <= BURST + 1; attempt += 1) {
      const response = await signInWith({ "x-forwarded-for": `192.0.2.${attempt}, 203.0.113.7` });
      statuses.push(response.status);
    }

    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it("does not hold one visitor's attempts against another", async () => {
    for (let attempt = 0; attempt <= BURST; attempt += 1) {
      await signInWith({ "x-forwarded-for": "203.0.113.7" });
    }

    const response = await signInWith({ "x-forwarded-for": "203.0.113.8" });

    expect(response.status).toBe(200);
  });
});
