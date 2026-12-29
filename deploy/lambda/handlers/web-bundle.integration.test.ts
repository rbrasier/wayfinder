import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultOpenNextOutput } from "../infra/wayfinder-lambda-stack.js";
import { onePagePdf } from "../test-fixtures/one-page-pdf.js";
import { startSecretsManager, type SecretsManagerStub } from "../test-fixtures/secrets-manager.js";

// The real OpenNext output, so `npm run build:web` has to have run. It fails without it.
const probe = join(dirname(fileURLToPath(import.meta.url)), "..", "test-fixtures", "web-bundle-probe.mjs");
const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/wayfinder_lambda_test";

let secretsManager: SecretsManagerStub | undefined;
let workspace: string | undefined;
let result: Record<string, unknown>;

beforeAll(async () => {
  process.env.DATABASE_URL = databaseUrl;
  const { handler: migrate } = await import("./migrate.js");
  await migrate();

  secretsManager = await startSecretsManager({
    "arn:app": JSON.stringify({
      BETTER_AUTH_SECRET: "auth-secret-from-secrets-manager",
      SETTINGS_ENCRYPTION_KEY: "0".repeat(64),
    }),
    "arn:tick": "tick-from-secrets-manager",
  });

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
    [probe, deployed, onePagePdf("Quarterly supplier review").toString("base64")],
    {
      cwd: deployed,
      // Only what the function would have: nothing inherited from this process.
      env: {
        ...secretsManager.environment,
        NODE_ENV: "production",
        APPLICATION_SECRET_ARN: "arn:app",
        SCHEDULER_TICK_SECRET_ARN: "arn:tick",
        // The test database has no TLS, which a built address always asks for.
        DATABASE_URL: databaseUrl,
        BETTER_AUTH_URL: "https://wayfinder.example.com",
      },
    },
  );
  const line = stdout.split("\n").find((candidate) => candidate.startsWith("RESULT "));
  result = JSON.parse(line?.slice("RESULT ".length) ?? "{}");
});

afterAll(() => {
  secretsManager?.close();
  if (workspace) rmSync(workspace, { recursive: true, force: true });
});

describe("web function bundle", () => {
  it("serves a page", () => {
    expect(result.login).toBe(200);
  });

  it("answers through the runtime's response stream", () => {
    expect(result.streamed).toBe(true);
  });

  it("runs with the secrets it read as it started", () => {
    expect(result.tickWithoutSecret).toBe(401);
    expect(result.tickWithSecret).toBe(200);
  });

  it("reads a PDF", () => {
    expect(result.pdf).toContain("Quarterly supplier review");
  });
});
