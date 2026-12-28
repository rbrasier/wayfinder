import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BACKEND_CREDENTIALS, planLaunch, presentCredentials } from "./launch-plan.mjs";

const combined = { DATABASE_URL: "postgres://user:pass@db/wayfinder", BETTER_AUTH_SECRET: "auth-secret", TZ: "UTC" };
const split = { BACKEND_URL: "https://backend.internal", UI_BACKEND_SECRET: "s".repeat(32), TZ: "UTC" };
const options = { backendPort: 41000, generatedSecret: "g".repeat(64) };

const plan = (environment: Record<string, string>) => planLaunch(environment, options);

describe("a combined deployment", () => {
  it("starts a backend with the operator's settings, on the port and secret chosen for this boot", () => {
    const { backend } = plan(combined);

    expect(backend).toMatchObject({ ...combined, BACKEND_PORT: "41000", UI_BACKEND_SECRET: "g".repeat(64) });
  });

  it("points the UI at that backend and gives it no other credential", () => {
    const { ui, problem } = plan(combined);

    expect(problem).toBeNull();
    expect(ui).toEqual({
      TZ: "UTC",
      BACKEND_URL: "http://127.0.0.1:41000",
      UI_BACKEND_SECRET: "g".repeat(64),
      WAYFINDER_COMBINED: "true",
    });
  });

  it("does not reuse a secret meant for a split deployment", () => {
    const { ui, backend } = plan({ ...combined, UI_BACKEND_SECRET: "s".repeat(32) });

    expect(ui.UI_BACKEND_SECRET).toBe("g".repeat(64));
    expect(backend?.UI_BACKEND_SECRET).toBe("g".repeat(64));
  });

  it("treats an empty BACKEND_URL as unset, as a copied .env leaves it", () => {
    expect(plan({ ...combined, BACKEND_URL: "" }).backend).not.toBeNull();
  });
});

describe("a split deployment", () => {
  it("starts only the UI, with the environment as given", () => {
    expect(plan(split)).toEqual({ problem: null, ui: split, backend: null });
  });

  it("refuses a backend credential, naming it without showing its value", () => {
    const { problem } = plan({ ...split, DATABASE_URL: "postgres://user:hunter2@db/x", SMTP_PASS: "hunter3" });

    expect(problem).toContain("DATABASE_URL, SMTP_PASS");
    expect(problem).not.toContain("hunter");
  });

  it("refuses to start without a usable secret", () => {
    expect(plan({ ...split, UI_BACKEND_SECRET: "" }).problem).toContain("UI_BACKEND_SECRET");
    expect(plan({ ...split, UI_BACKEND_SECRET: "short" }).problem).toContain("32");
  });

  it("refuses an address it cannot use", () => {
    expect(plan({ ...split, BACKEND_URL: "backend:3001" }).problem).toContain("BACKEND_URL");
  });

  it("does not let an operator claim to be combined, which would open internal addresses", () => {
    expect(plan({ ...split, WAYFINDER_COMBINED: "true" }).ui).not.toHaveProperty("WAYFINDER_COMBINED");
  });
});

describe("the list of backend credentials", () => {
  // Every name in the backend's settings that reads like a credential must be listed
  // or be named here as harmless, so a new secret cannot be missed.
  const NOT_CREDENTIALS = new Set([
    "UI_BACKEND_SECRET", // The one secret the UI does hold.
    "LANGFUSE_PUBLIC_KEY",
    "RATE_LIMIT_MAX_KEYS",
  ]);
  const readsLikeCredential = /(SECRET|_KEY|KEY_ID|PASS|PASSWORD|TOKEN|DATABASE\w*_URL|PRIVATE|CREDENTIAL)/;

  const declaredIn = (path: string): string[] => {
    const source = readFileSync(fileURLToPath(new URL(`../../../api/src/${path}`, import.meta.url)), "utf8");
    return [...source.matchAll(/^\s{2,4}([A-Z][A-Z0-9_]+):/gm)].map(([, name]) => name ?? "");
  };

  it.each(["env.ts", "lib/env.ts"])("covers every secret in the backend's %s", (path) => {
    const declared = declaredIn(path);
    const missing = declared.filter(
      (name) => readsLikeCredential.test(name) && !BACKEND_CREDENTIALS.includes(name) && !NOT_CREDENTIALS.has(name),
    );

    expect(declared).toContain("DATABASE_URL");
    expect(missing).toEqual([]);
  });

  it("ignores a name that is set to nothing", () => {
    expect(presentCredentials({ DATABASE_URL: "", SMTP_PASS: "x" })).toEqual(["SMTP_PASS"]);
  });
});
