import { execFile } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUiCallerSigner } from "../../../packages/shared/src/ui-caller-token.js";
import { startSecretsManager, type SecretsManagerStub } from "../test-fixtures/secrets-manager.js";
import { synthStack, type SynthesisedStack } from "../test-fixtures/synth-stack.js";

// Runs the files that are deployed, not the source they came from: a file the
// application reads at run time is there in the source tree and can be missing here.
const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/wayfinder_lambda_test";

const uiBackendSecret = "ui-backend-secret-from-secrets-manager";

const sql = postgres(databaseUrl, { max: 1 });

let stack: SynthesisedStack;
let secretsManager: SecretsManagerStub | undefined;

beforeAll(async () => {
  stack = synthStack();
  secretsManager = await startSecretsManager({
    "arn:app": JSON.stringify({
      SETTINGS_ENCRYPTION_KEY: "0".repeat(64),
      RETENTION_ENABLED: "true",
      BETTER_AUTH_SECRET: "auth-secret-from-secrets-manager",
    }),
    "arn:tick": "tick-from-secrets-manager",
    "arn:link": uiBackendSecret,
  });
});

afterAll(async () => {
  secretsManager?.close();
  await sql.end();
});

// A streamed answer, put back together as the head and body the runtime would send.
const STREAMING_RUNTIME = `
  const { PassThrough } = await import("node:stream");
  const { text } = await import("node:stream/consumers");
  globalThis.awslambda = {
    streamifyResponse: (handler) => async (event) => {
      const stream = new PassThrough();
      const body = text(stream);
      await handler(event, stream, {});
      return { ...stream.head, body: await body };
    },
    HttpResponseStream: { from: (stream, head) => Object.assign(stream, { head }) },
  };`;

const invoke = async (functionName: string, event: unknown = {}): Promise<unknown> => {
  const directory = stack.bundleOf(functionName);
  const script = `${STREAMING_RUNTIME}
    const { handler } = await import(${JSON.stringify(pathToFileURL(join(directory, "index.mjs")).href)});
    const result = await handler(${JSON.stringify(event)}, {}, () => {});
    console.log("RESULT " + JSON.stringify(result));
    process.exit(0);`;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], {
    // Lambda starts a function in its own directory, with only its own variables.
    cwd: directory,
    env: {
      ...secretsManager?.environment,
      NODE_ENV: "production",
      APPLICATION_SECRET_ARN: "arn:app",
      SCHEDULER_TICK_SECRET_ARN: "arn:tick",
      UI_BACKEND_SECRET_ARN: "arn:link",
      BETTER_AUTH_URL: "https://wayfinder.example.com",
      // The test database has no TLS, which a built address always asks for.
      DATABASE_URL: databaseUrl,
    },
  });
  const line = stdout.split("\n").find((candidate) => candidate.startsWith("RESULT "));
  return JSON.parse(line?.slice("RESULT ".length) ?? "null");
};

describe("packaged handlers", () => {
  // First, because it prepares the database for the rest.
  it("migrates, with the SQL it was deployed with", async () => {
    expect(await invoke("MigrateFunction")).toEqual({ migrated: true });
  });

  it.each([
    ["ExtractionTickFunction", "extraction_worker"],
    ["McpCallTickFunction", "mcp_call_worker"],
    ["RetentionTickFunction", "retention_worker"],
  ])("ticks %s, and the database records it", async (functionName, job) => {
    await sql`delete from job_registry where name = ${job}`;

    expect(await invoke(functionName)).toEqual({ job, ticked: true });

    // A worker logs a failure rather than throwing, so its answer alone proves little.
    const [row] = await sql`select last_run_at, last_error from job_registry where name = ${job}`;
    expect(row).toMatchObject({ last_run_at: expect.any(Date), last_error: null });
  });

  it("ticks the scheduler", async () => {
    expect(await invoke("SchedulerTickFunction")).toEqual({ ticked: true });
  });

  it("answers the UI's requests as the backend, and nobody else's", async () => {
    const path = "/api/trpc/settings.getBranding";
    const request = (headers: Record<string, string>) => ({
      rawPath: path,
      rawQueryString: "",
      headers,
      requestContext: { http: { method: "GET" } },
      isBase64Encoded: false,
    });
    const signature = await createUiCallerSigner(uiBackendSecret)("GET", path);

    expect(await invoke("BackendFunction", request(signature))).toMatchObject({
      statusCode: 200,
      body: expect.stringContaining('"displayName":"Wayfinder"'),
    });
    expect(await invoke("BackendFunction", request({}))).toMatchObject({ statusCode: 401 });
  });

  it("answers a Function URL request", async () => {
    const response = await invoke("ApiFunction", {
      version: "2.0",
      rawPath: "/health",
      rawQueryString: "",
      headers: { host: "wayfinder.example.com" },
      requestContext: { http: { method: "GET", path: "/health", sourceIp: "203.0.113.1" }, stage: "$default" },
      isBase64Encoded: false,
    });

    expect(response).toMatchObject({ statusCode: 200 });
  });
});
