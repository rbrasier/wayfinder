import { execFile } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultOpenNextOutput } from "../infra/wayfinder-lambda-stack.js";
import { startSecretsManager, type SecretsManagerStub } from "../test-fixtures/secrets-manager.js";

// The real OpenNext output, so `npm run build:web` has to have run. It fails without it.
const probe = join(dirname(fileURLToPath(import.meta.url)), "..", "test-fixtures", "web-bundle-probe.mjs");
const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/wayfinder_lambda_test";

const uiBackendSecret = "ui-backend-secret-from-secrets-manager";

let secretsManager: SecretsManagerStub | undefined;
let backend: Server | undefined;
let workspace: string | undefined;
let result: Record<string, unknown>;

beforeAll(async () => {
  process.env.DATABASE_URL = databaseUrl;
  const { handler: migrate } = await import("./migrate.js");
  await migrate();

  // The real backend, so that a page shows what the two say to each other.
  process.env.SETTINGS_ENCRYPTION_KEY ??= "0".repeat(64);
  process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-of-32-characters";
  process.env.BETTER_AUTH_URL = "https://wayfinder.example.com";
  const { buildApp } = await import("../../../apps/api/src/app.js");
  const { mountApplication } = await import("../../../apps/api/src/http/application.js");
  const { getContainer } = await import("./container.js");
  const app = buildApp(await getContainer(), (target) => mountApplication(target, uiBackendSecret));
  backend = app.listen(0, "127.0.0.1");
  await once(backend, "listening");

  secretsManager = await startSecretsManager({ "arn:link": uiBackendSecret });

  // Outside the repository, so a module the output lacks cannot be found in a parent's
  // node_modules.
  workspace = mkdtempSync(join(tmpdir(), "wayfinder-web-"));
  const deployed = join(workspace, "web");
  cpSync(join(defaultOpenNextOutput, "server-functions", "default"), deployed, {
    recursive: true,
    verbatimSymlinks: true,
  });

  const { stdout } = await promisify(execFile)(
    process.execPath,
    [probe, deployed],
    {
      cwd: deployed,
      // Only what the function would have: nothing inherited from this process.
      env: {
        ...secretsManager.environment,
        NODE_ENV: "production",
        BACKEND_URL: `http://127.0.0.1:${(backend.address() as AddressInfo).port}`,
        UI_BACKEND_SECRET_ARN: "arn:link",
      },
    },
  );
  const line = stdout.split("\n").find((candidate) => candidate.startsWith("RESULT "));
  result = JSON.parse(line?.slice("RESULT ".length) ?? "{}");
});

afterAll(() => {
  secretsManager?.close();
  backend?.closeAllConnections();
  backend?.close();
  if (workspace) rmSync(workspace, { recursive: true, force: true });
});

describe("UI function bundle", () => {
  it("serves a page", () => {
    expect(result.login).toBe(200);
    expect(result.loginShowsAProblem).toBe(false);
  });

  it("answers through the runtime's response stream", () => {
    expect(result.streamed).toBe(true);
  });

  it("signs its requests with the key it read as it started", () => {
    expect(result.branding).toContain('"displayName":"Wayfinder"');
  });

  it("keeps the backend's internal addresses private", () => {
    expect(result.tick).toBe(404);
  });
});
