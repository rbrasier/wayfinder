import { once } from "node:events";
import { readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { createUiCallerSigner } from "@wayfinder/shared/ui-caller-token";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import type { Container } from "../container.js";
import { APPLICATION_ROUTES, buildApplicationRouter } from "./application-routes.js";
import { isVerifiedUiCaller, requireUiCaller } from "./ui-caller.js";

const secret = "a-shared-secret-of-at-least-32-characters";
const sign = createUiCallerSigner(secret);

// `[id]` in a folder name is `:id` in Express; `[...all]` is `*`.
const toExpressPath = (folder: string): string =>
  `/${folder.replace(/\[\.\.\.\w+\]/g, "*").replace(/\[(\w+)\]/g, ":$1")}`;

const routeFolders = readdirSync(join(import.meta.dirname, "routes"), { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith("route.ts"))
  .map(dirname);

describe("the application routes", () => {
  it("are every route file, at the address its folder names", () => {
    const mounted = APPLICATION_ROUTES.map(({ path }) => path).sort();

    expect(mounted).toEqual(routeFolders.map(toExpressPath).sort());
  });
});

describe("the api process in a split deployment", () => {
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    const container = { services: { errorLogger: { log: vi.fn() } }, env: {} } as unknown as Container;
    const app = buildApp(container, (target) => {
      target.use(
        "/api",
        requireUiCaller(secret),
        buildApplicationRouter({
          publicOrigin: "https://wayfinder.example",
          isTrustedCaller: isVerifiedUiCaller,
          onError: vi.fn(),
        }),
      );
    });
    server = createServer(app).listen(0, "127.0.0.1");
    await once(server, "listening");
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => server.close());

  it.each(APPLICATION_ROUTES.map(({ path }) => `/api${path.replace(/:\w+|\*/g, "x")}`))(
    "refuses an unsigned caller at %s",
    async (path) => {
      expect((await fetch(`${origin}${path}`)).status).toBe(401);
      expect((await fetch(`${origin}${path}`, { method: "POST", body: "{}" })).status).toBe(401);
    },
  );

  it("offers no other site's page access to the application", async () => {
    const preflight = await fetch(`${origin}/api/trpc/user.me`, {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "POST" },
    });

    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers a signed caller asking for an unknown address or method", async () => {
    const call = async (method: string, path: string) =>
      (await fetch(`${origin}${path}`, { method, headers: await sign(method, path) })).status;

    expect(await call("GET", "/api/nothing-here")).toBe(404);
    expect(await call("DELETE", "/api/impersonation/start")).toBe(405);
  });
});
